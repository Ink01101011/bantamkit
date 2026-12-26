//! J94-4P (#316 G6): the two adapters that take the skill state's tag round trip in one call
//! each, `parseJsonJs` (`parse_json_js`) and `dumpJsonJs` (`dump_json_js`), and the `wellFormed`
//! adapter's surrogate-free shortcut.
//!
//! Pinned EQUAL to the calls they stand for, in Python, as typed trees (each container's type
//! and keys in order, an int's value, a float's `repr`, `True` apart from `1`) or the same
//! exception type and sentence:
//! - `parse_json_js(s)` against `{t: parse_json(s).t, tags: the dict's tags, value: to_js(
//!   parse_json(s))}` over 20,000 seeded JSON texts (ints at and past 2**53 beside strings of
//!   16+ digits, which take the `parse_int` branch, floats, NaN, `-0`, nested documents, lone
//!   surrogate escapes, astral text, a 5,000-digit int, malformed texts and non-strings);
//! - `dump_json_js(v, o)` against `dump_json(from_js(v), o)` over the parsed values and the
//!   options `{}`, `{indent: 2, sortKeys: true, ensureAscii: false}`, `{separators: [",", ":"]}`,
//!   plus values the lift refuses (a set, a function, `undefined` inside a list, an int past the
//!   double range);
//! - `skip_well_formed(s, replace)` against `wellFormed`'s compiled `replace` over seeded strings holding lone
//!   surrogates, pairs, astral and ASCII text, and non-strings (its TypeError);
//! - `buffer_from(s)` (the strict encode first, the U+FFFD scan only on `UnicodeEncodeError`)
//!   against each lone surrogate written as EF BF BD, over the same strings, and one literal of
//!   what Node's `Buffer.from` writes.

use std::path::{Path, PathBuf};
use std::process::Command;

fn python() -> String {
    std::env::var("CRABPOT_PYTHON").unwrap_or_else(|_| "python3".to_string())
}

fn scratch(name: &str) -> PathBuf {
    let dir = std::env::temp_dir().join(format!("crabpot-{name}-{}", std::process::id()));
    let _ = std::fs::remove_dir_all(&dir);
    std::fs::create_dir_all(&dir).unwrap();
    dir
}

fn package(dir: &Path) {
    let package = dir.join("pkg");
    std::fs::create_dir_all(&package).unwrap();
    std::fs::write(package.join("__init__.py"), "").unwrap();
    std::fs::write(
        package.join("_crabpot_runtime.py"),
        crabpot::runtime_single(),
    )
    .unwrap();
    std::fs::write(
        package.join("_crabpot_adapters.py"),
        crabpot_bantamkit::adapters_module("._crabpot_runtime"),
    )
    .unwrap();
    // The codec (`wellFormed`'s compiled `replace`) and what the adapters import lazily, #316 J103-AX,
    // `parse_json`'s depth (`jsondepth`'s `PARSE_JSON_DEPTH`). Compiled here from bantamkit's
    // TypeScript, so that they share this package's runtime: the committed modules import the
    // installed `crabpot_runtime`, whose `undefined` and Map would be other objects than these.
    let options = crabpot::Options {
        runtime_module: Some("._crabpot_runtime".to_string()),
        ..crabpot_bantamkit::options()
    };
    for call in [
        &["memory/pyyaml.ts", "memory/factfile.ts"][..],
        &["jsondepth.ts"][..],
    ] {
        let sources: Vec<(String, String)> = call
            .iter()
            .map(|name| {
                let path = format!("runtime-ts/src/{name}");
                let text = std::fs::read_to_string(crabpot_bantamkit::repo_root().join(&path));
                (path, text.unwrap())
            })
            .collect();
        let inputs: Vec<(&str, &str)> = sources
            .iter()
            .map(|(path, text)| (path.as_str(), text.as_str()))
            .collect();
        for module in crabpot::compile_modules(&inputs, &options)
            .unwrap_or_else(|lines| panic!("refused:\n{}", lines.join("\n")))
        {
            let file = package.join(format!("{}.py", module.py_module));
            std::fs::write(file, &module.code).unwrap();
        }
    }
}

fn run_python(script: &str, dir: &Path) -> String {
    let python = python();
    let run = Command::new(&python)
        .arg("-c")
        .arg(script)
        .arg(dir)
        .output()
        .unwrap_or_else(|err| panic!("cannot run {python}: {err} (set CRABPOT_PYTHON)"));
    assert!(
        run.status.success(),
        "{}",
        String::from_utf8_lossy(&run.stderr)
    );
    String::from_utf8(run.stdout).unwrap()
}

const SCRIPT: &str = r#"
import json, math, random, sys
sys.path.insert(0, sys.argv[1])
from pkg import _crabpot_adapters as A
from pkg import _crabpot_runtime as R

def canon(x):
    k = type(x)
    if k is dict:
        return ("dict", tuple((key, canon(v)) for key, v in x.items()))
    if k is list:
        return ("list", tuple(canon(v) for v in x))
    if isinstance(x, R._JsMap):
        return ("map", tuple((key, canon(v)) for key, v in x._entries.items()))
    if k is float:
        return ("float", repr(x))
    return (k.__name__, x)

def outcome(f, *args):
    try:
        return ("ok", canon(f(*args)))
    except Exception as e:
        return ("raise", type(e).__name__, str(e))

def general_parse(s):
    py = A.parse_json(s)
    tags = R._JsMap()
    if py["t"] == "dict":
        tags._entries = {k: v["t"] for k, v in py["v"]._entries.items()}
    return {"t": py["t"], "tags": tags, "value": A._to_js(py)}

rnd = random.Random(9444)
STRS = ["", "a", "ไทย", "\U0001F600", "1234567890123456", "\\ud83d", "\\ude00x", "__proto__", "01"]
INTS = [0, 1, -1, 2**53, 2**53 + 1, -(2**53) - 1, 10**15, 10**16, 12345678901234567890, 2**64]
FLOATS = ["1.5", "-0.0", "1e400", "NaN", "-Infinity", "5.0", "1e21", "0.1"]
def value(depth=0):
    r = rnd.random()
    if depth < 4 and r < 0.2:
        return "{" + ", ".join(f'"{rnd.choice(STRS)}{i}": {value(depth + 1)}' for i in range(rnd.randrange(4))) + "}"
    if depth < 4 and r < 0.35:
        return "[" + ", ".join(value(depth + 1) for _ in range(rnd.randrange(4))) + "]"
    if r < 0.55:
        return str(rnd.choice(INTS))
    if r < 0.7:
        return rnd.choice(FLOATS)
    if r < 0.9:
        return '"' + rnd.choice(STRS) + '"'
    return rnd.choice(["true", "false", "null"])

texts = [value() for _ in range(20000)]
texts += ['{"version": 1, "skills": {"a": {"hash": "' + "1" * 64 + '"}}}', "1" * 5000, "[" + "1" * 5000 + "]",
          "", "x", "[1,", '{"a": 1,}', "[" * 600 + "]" * 600, '{"a": 1, "a": 2.5}']
bad = taken = 0
for t in texts:
    if outcome(A.parse_json_js, t) != outcome(general_parse, t):
        bad += 1
        if bad < 5:
            print("PARSE DIFF", repr(t)[:120])
    if "0" * 16 in t.translate(str.maketrans("123456789", "000000000")):
        taken += 1
for v in [None, 5, b"[]"]:
    if outcome(A.parse_json_js, v)[0] != "raise":
        bad += 1
print("parse", len(texts), "hook", taken > 1000, "bad", bad)

OPTIONS = [R._JS_UNDEFINED, {}, {"indent": 2, "sortKeys": True, "ensureAscii": False}, {"separators": [",", ":"]}]
values = []
for t in texts[:20000]:
    try:
        values.append(A._to_js(A.parse_json(t)))
    except Exception:
        pass
values += [{1, 2}, [R._JS_UNDEFINED], {"a": R._JS_UNDEFINED}, 10**400, [lambda: 1], {"k": [1, {"j": 2**53 + 1}]}]
bad = 0
for v in values:
    o = rnd.choice(OPTIONS)
    if outcome(A.dump_json_js, v, o) != outcome(lambda a, b: A.dump_json(A.from_js(a), b), v, o):
        bad += 1
        if bad < 5:
            print("DUMP DIFF", repr(v)[:120], o)
print("dump", len(values), "bad", bad)

import importlib
replace = importlib.import_module(A.__package__ + ".factfile")._replace_lone_surrogates
pool = ["a", "ก", "\ud83d", "\ude00", "\U0001F600", "𐀀", " ", "�"]
bad = 0
strs = ["".join(rnd.choice(pool) for _ in range(rnd.randrange(8))) for _ in range(20000)]
for s in strs + [None, 5, ["a"]]:
    if outcome(A.skip_well_formed, s, replace) != outcome(replace, s):
        bad += 1
print("well_formed", len(strs) + 3, "bad", bad)

# `Buffer.from(s, 'utf8')`: Node writes each lone surrogate as U+FFFD (EF BF BD).
bad = 0
for s in strs:
    want = "".join("\ufffd" if 0xD800 <= ord(c) <= 0xDFFF else c for c in s).encode("utf-8")
    if bytes(A.buffer_from(s, "utf8")) != want:
        bad += 1
if bytes(A.buffer_from("a\ud83db\U0001F600")) != b"a\xef\xbf\xbdb\xf0\x9f\x98\x80":
    bad += 1
print("buffer_from", len(strs) + 1, "bad", bad)
"#;

#[test]
fn j94_4p_adapters_answer_as_the_calls_they_stand_for() {
    let dir = scratch("j94-4p-adapters");
    package(&dir);
    assert_eq!(
        run_python(SCRIPT, &dir),
        "parse 20009 hook True bad 0\ndump 20006 bad 0\nwell_formed 20003 bad 0\nbuffer_from 20001 bad 0\n"
    );
}
