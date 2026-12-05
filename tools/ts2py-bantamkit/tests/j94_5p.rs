//! J94-5P (#316 G6): the `pysem.ts` rows `pyStartsWithAlpha` (`py_starts_with_alpha`,
//! `s[:1].isalpha()`) and `pyEndsWithAlpha` (`py_ends_with_alpha`, `s[-1:].isalpha()`), which
//! `skillaudit.ts`'s apostrophe test calls on the text either side of a `'`.
//!
//! - Against Node v26.13.0: 28 texts (empty, ASCII, Thai with a combining mark, astral letters
//!   and symbols, lone surrogates at either end, `Lt`, `Lm`, `Nl`, `Lo` code points), each pair
//!   of answers as `node` printed it for `runtime-ts/dist/pysem.js` (the literal below).
//! - Against `py_is_alpha` of the first (last) code point, over every code point as a one-point
//!   text and 20,000 seeded texts holding lone surrogates, pairs, astral and combining text;
//!   anything but a `str` refused (TypeError), as the row says.
//! - Red under a mutation of each adapter (`j94_5p_each_adapter_goes_red`).

use std::path::{Path, PathBuf};
use std::process::Command;

fn python() -> String {
    std::env::var("TS2PY_PYTHON").unwrap_or_else(|_| "python3".to_string())
}

fn scratch(name: &str) -> PathBuf {
    let dir = std::env::temp_dir().join(format!("ts2py-{name}-{}", std::process::id()));
    let _ = std::fs::remove_dir_all(&dir);
    std::fs::create_dir_all(&dir).unwrap();
    dir
}

fn package(dir: &Path, adapters: &str) {
    let package = dir.join("pkg");
    std::fs::create_dir_all(&package).unwrap();
    std::fs::write(package.join("__init__.py"), "").unwrap();
    std::fs::write(package.join("_ts2py_runtime.py"), ts2py::RUNTIME).unwrap();
    std::fs::write(package.join("_ts2py_adapters.py"), adapters).unwrap();
}

fn run_python(script: &str, dir: &Path) -> String {
    let python = python();
    let run = Command::new(&python)
        .arg("-c")
        .arg(script)
        .arg(dir)
        .output()
        .unwrap_or_else(|err| panic!("cannot run {python}: {err} (set TS2PY_PYTHON)"));
    assert!(
        run.status.success(),
        "{}",
        String::from_utf8_lossy(&run.stderr)
    );
    String::from_utf8(run.stdout).unwrap()
}

/// What `node` printed for `pyStartsWithAlpha(s) ? 1 : 0, pyEndsWithAlpha(s) ? 1 : 0` over the
/// texts the script below builds, in that order.
const NODE: &str = "[[0,0],[1,1],[0,0],[0,0],[1,1],[0,0],[1,1],[0,0],[1,1],[0,0],[0,0],[1,0],[0,1],[0,1],[1,1],[0,1],[1,0],[1,1],[1,1],[1,1],[1,1],[0,0],[1,1],[0,0],[1,1],[0,1],[1,1],[1,1]]";

const SCRIPT: &str = r#"
import json, random, sys
sys.path.insert(0, sys.argv[1])
from pkg import _ts2py_adapters as A

lead, trail = "\ud800", "\udc00"
S = ["", "a", "1", "'", "ก", "่", "\U00020000", "\U0001F600", "\U0001D400", lead, trail, "a" + lead,
     trail + "a", lead + "a", "ab", "1a", "a1", "Ω", "ß", "ǅ", "ʰ", "〇", "ª", "Ⅰ",
     "x\U00020000", "\U0001F600x", "don", "t"]
print(json.dumps([[int(A.py_starts_with_alpha(s)), int(A.py_ends_with_alpha(s))] for s in S], separators=(",", ":")))

bad = checked = 0
def same(label, got, want):
    global bad, checked
    checked += 1
    if got is not want:
        bad += 1
        if bad < 8:
            print("DIFF", label, repr(got), repr(want))
first = lambda s: s != "" and A.py_is_alpha(s[0])
last = lambda s: s != "" and A.py_is_alpha(s[-1])
for c in range(0x110000):
    s = chr(c)
    same("start", A.py_starts_with_alpha(s), A.py_is_alpha(s))
    same("end", A.py_ends_with_alpha(s), A.py_is_alpha(s))
rnd = random.Random(9455)
pool = ["a", "Z", "1", " ", "'", "ก", "่", "\U00020000", "\U0001F600", lead, trail, "́", "Ω", "-"]
for _ in range(20000):
    s = "".join(rnd.choice(pool) for _ in range(rnd.randrange(6)))
    same("start*", A.py_starts_with_alpha(s), first(s))
    same("end*", A.py_ends_with_alpha(s), last(s))
for v in [None, 1, ["a"], b"a"]:
    for f in (A.py_starts_with_alpha, A.py_ends_with_alpha):
        try:
            f(v)
            got = "answered"
        except TypeError:
            got = "TypeError"
        same("refused", got == "TypeError", True)
print("checked", checked, "bad", bad)
"#;

fn answers(adapters: &str) -> String {
    let dir = scratch(&format!("j94-5p-alpha-{}", adapters.len()));
    package(&dir, adapters);
    run_python(SCRIPT, &dir)
}

#[test]
fn j94_5p_alpha_rows_answer_like_node_and_py_is_alpha() {
    let adapters = ts2py_bantamkit::adapters_module("._ts2py_runtime");
    assert_eq!(
        answers(&adapters),
        format!("{NODE}\nchecked 2268232 bad 0\n")
    );
}

#[test]
fn j94_5p_each_adapter_goes_red() {
    let adapters = ts2py_bantamkit::adapters_module("._ts2py_runtime");
    for (label, from, to) in [
        (
            "starts reads the second code point",
            "    return s[:1].isalpha()\n",
            "    return s[1:2].isalpha()\n",
        ),
        (
            "ends reads the first code point",
            "    return s[-1:].isalpha()\n",
            "    return s[:1].isalpha()\n",
        ),
    ] {
        assert_eq!(
            adapters.matches(from).count(),
            1,
            "{label}: not in the module once"
        );
        let got = answers(&adapters.replacen(from, to, 1));
        assert!(
            !got.starts_with(&format!("{NODE}\n")) || !got.ends_with(" bad 0\n"),
            "{label}: the mutant stayed green: {got}"
        );
    }
}
