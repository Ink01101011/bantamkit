//! G9-1 (#316 G9, J97-4): `new Map(entries)` / `new Set(items)` with the argument `undefined` is an
//! empty collection, as it is with `null` (RULES.md, *J97-4*). An optional parameter left out
//! reaches the constructor as `_JS_UNDEFINED`, and `_JsMap` / `_JsSet` iterated it: a
//! `TypeError` where Node answers an empty Map (`hostinstall.ts`' `pyDict()` was the first caller).
//! Red before: `'_JsUndefined' object is not iterable`. Each expected value is what Node printed
//! for the same source.

use std::process::Command;

const SOURCE: &str = r#"
const mk = (entries?: Iterable<readonly [string, number]>): Map<string, number> => new Map(entries);
const st = (items?: Iterable<string>): Set<string> => new Set(items);

export function probe(): unknown[] {
  const a = mk();
  const b = mk(undefined);
  const c = mk([['k', 1]]);
  const d = st();
  const e = st(undefined);
  const f = st(['x', 'x', 'y']);
  return [a.size, b.size, c.size, [...c].join('|'), d.size, e.size, f.size, [...f].join('|'), a.get('k') === undefined];
}
"#;

#[test]
fn a_map_or_set_of_undefined_is_empty() {
    let module = ts2py::compile(SOURCE, "g91.ts", &ts2py::Options::default())
        .unwrap_or_else(|lines| panic!("refused:\n{}", lines.join("\n")));
    let dir = std::env::temp_dir().join(format!("ts2py-g91-{}", std::process::id()));
    let _ = std::fs::remove_dir_all(&dir);
    std::fs::create_dir_all(&dir).unwrap();
    std::fs::write(dir.join("g91.py"), module).unwrap();
    let python = std::env::var("TS2PY_PYTHON").unwrap_or_else(|_| "python3".to_string());
    let out = Command::new(&python)
        .arg("-c")
        .arg("import json, g91\nprint(json.dumps(g91.probe(), separators=(',', ':')))")
        .current_dir(&dir)
        .output()
        .unwrap_or_else(|err| panic!("cannot run {python}: {err}"));
    let _ = std::fs::remove_dir_all(&dir);
    assert!(
        out.status.success(),
        "{}",
        String::from_utf8_lossy(&out.stderr)
    );
    // Node v26.13.0: [0,0,1,"k,1",0,0,2,"x|y",true]
    assert_eq!(
        String::from_utf8(out.stdout).unwrap(),
        "[0,0,1,\"k,1\",0,0,2,\"x|y\",true]\n"
    );
}
