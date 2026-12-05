//! J96-P (#316 G8): `_js_code_units` does not look a long text up in `_JS_UNITS` (RULES.md,
//! *J96-P*, G8-1).
//!
//! A text longer than `_JS_UNITS_LONGEST` is never stored in `_JS_UNITS` (J90-3 holds it by
//! identity in `_JS_UNITS_LAST`), so the lookup could only miss, and it hashed the whole text to
//! do so: 4 ms of the generated reader's 13 MB text row (`BINARY_CONTROL.exec` over the decoded
//! file). No answer moves: the units are `_js_code_units_of`'s either way, pinned here against it
//! over seeded texts (ASCII, BMP, astral, lone surrogates, at and around the length bound), and
//! a long text is shown never to be hashed (a `str` whose `__hash__` raises), red before.

use std::path::{Path, PathBuf};
use std::process::Command;

fn python() -> String {
    std::env::var("TS2PY_PYTHON").unwrap_or_else(|_| "python3".to_string())
}

fn scratch(name: &str) -> PathBuf {
    let dir = std::env::temp_dir().join(format!("ts2py-{name}-{}", std::process::id()));
    let _ = std::fs::remove_dir_all(&dir);
    std::fs::create_dir_all(dir.join("pkg")).unwrap();
    dir
}

fn package(dir: &Path) {
    std::fs::write(dir.join("pkg").join("__init__.py"), "").unwrap();
    std::fs::write(
        dir.join("pkg").join("_ts2py_runtime.py"),
        ts2py::shipped(ts2py::RUNTIME, ts2py::host::DEFAULT_SHIPPED_NOTE),
    )
    .unwrap();
}

const SCRIPT: &str = r#"
import random, sys
sys.path.insert(0, sys.argv[1])
from pkg import _ts2py_runtime as r

class NoHash(str):
    """A text that refuses to be hashed: a dict lookup of it raises."""
    def __hash__(self):
        raise AssertionError("hashed a long text")

LONG = r._JS_UNITS_LONGEST
checked = 0
# Long texts: never hashed, held by identity, the units `_js_code_units_of`'s.
for body, want in [
    (chr(0x17E) * (LONG + 1), chr(0x17E) * (LONG + 1)),
    (("a" + chr(0x1F600)) * (LONG // 2 + 1), ("a" + chr(0xD83D) + chr(0xDE00)) * (LONG // 2 + 1)),
    (("x" + chr(0xD800)) * (LONG // 2 + 1), ("x" + chr(0xD800)) * (LONG // 2 + 1)),
]:
    text = NoHash(body)
    before = len(r._JS_UNITS)
    units = r._js_code_units(text)
    assert units == want, "long units"
    assert r._JS_UNITS_LAST[0][0] is text, "held by identity"
    assert r._js_code_units(text) is units, "the held units answered again"
    assert len(r._JS_UNITS) == before, "a long text entered the cache"
    checked += 1
# Short and boundary texts: the cache as before, and every answer `_js_code_units_of`'s.
rnd = random.Random(9696)
pool = ["a", chr(0x17E), chr(0x1F600), chr(0xD800), chr(0xDFFF), chr(10), chr(0xE01), " "]
for n in [0, 1, 2, LONG - 1, LONG, LONG + 1]:
    for _ in range(3):
        text = "".join(rnd.choice(pool) for _ in range(n))
        assert r._js_code_units(text) == r._js_code_units_of(text), ("boundary", n)
        checked += 1
for _ in range(3000):
    text = "".join(rnd.choice(pool) for _ in range(rnd.randrange(12)))
    assert r._js_code_units(text) == r._js_code_units_of(text), "short"
    checked += 1
short = chr(0x17E) + chr(0x1F600) + " short"
r._js_code_units(short)
assert r._JS_UNITS.get(short) == r._js_code_units_of(short), "a short text is cached"
print("checked", checked)
"#;

#[test]
fn j96p_a_long_text_is_not_looked_up_in_the_units_cache() {
    let dir = scratch("j96p");
    package(&dir);
    let out = Command::new(python())
        .arg("-c")
        .arg(SCRIPT)
        .arg(&dir)
        .current_dir(&dir)
        .output()
        .expect("python");
    assert!(
        out.status.success(),
        "{}",
        String::from_utf8_lossy(&out.stderr)
    );
    let stdout = String::from_utf8(out.stdout).unwrap();
    assert!(stdout.starts_with("checked "), "{stdout}");
    let _ = std::fs::remove_dir_all(&dir);
}
