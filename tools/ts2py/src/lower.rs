//! TypeScript AST (oxc) to Python source, for the subset `SUBSET.md` lists.
//!
//! Every construct outside the subset is refused with a span and a construct name; lowering keeps
//! going after a refusal so one run reports every offence, and the caller writes nothing when any
//! refusal was recorded.

use std::collections::{BTreeMap, BTreeSet, HashMap, HashSet};

use oxc_ast::ast::*;
use oxc_span::{GetSpan, Span};

use crate::adapters::{AdapterKind, AdapterTable, Contract};
use crate::pyfmt::{is_py_keyword, py_name, py_number, py_str, py_str_utf16};
use crate::types::{self, Assume, ClassInfo, DeclTy, Fact, Key, MODULE, Observed, TypeDecls};

/// One refusal: where, and what construct.
pub struct Refusal {
    pub span: Span,
    pub construct: String,
}

// Python precedence levels, low to high. A child printed below the level its slot needs is
// parenthesised.
const LAMBDA: u8 = 1;
const TERNARY: u8 = 2;
const OR: u8 = 3;
const AND: u8 = 4;
const NOT: u8 = 5;
const CMP: u8 = 6;
const ADD: u8 = 11;
const MUL: u8 = 12;
const UNARY: u8 = 13;
const ATOM: u8 = 16;

/// A lowered expression and what is statically known about its value.
#[derive(Clone, Default)]
struct Py {
    code: String,
    prec: u8,
    /// Always a Python `bool`, so it can stand in a condition without `_js_truthy`.
    is_bool: bool,
    /// Always a number that is not a bool, so `===` against a number literal may be `==`.
    is_num: bool,
    /// Always a `str`.
    is_str: bool,
    /// J89-3: always a Python `float` (`types::Fact::f64`); set only with `is_num` and `is_double`.
    is_f64: bool,
    /// A value a JS double holds exactly (or not a number at all), so `_js_num` would return it
    /// unchanged: a literal, a length, the result of an arithmetic lowering.
    is_double: bool,
    /// Evaluating it has no side effect, so `||`, `&&`, `??` may evaluate it eagerly.
    pure: bool,
    /// J86: a string whose first UTF-16 unit is known not to be a trail surrogate (or that is
    /// empty), so nothing concatenated before it can complete a surrogate pair.
    safe_start: bool,
    /// J86: a string whose last unit is known not to be a lead surrogate (or that is empty).
    safe_end: bool,
    /// J87: always a Python `list` (a JS array).
    is_list: bool,
    /// J91-1 (#341): always a `_JsMap` itself (`types::Fact::map`).
    is_map: bool,
    /// J91-1: always a safe int (`types::Fact::int_`); set only with `is_num` and `is_double`.
    is_int: bool,
    /// J91-1: always an index (`types::Fact::idx`); set only with `is_int`.
    is_idx: bool,
    /// J87: always a compiled `re.Pattern` without the `g` flag.
    is_regex: bool,
    /// J91-3 (#341): always a `_JsGlobalRegExp` (`types::Fact::gregex`).
    is_gregex: bool,
    /// J91-3: a list, Map or Set nothing else can reach (`types::Fact::own`).
    own: bool,
    /// J87: a fresh array of exactly these element facts (`types::Fact::tuple`).
    tuple: Option<Vec<Fact>>,
    /// J87: what every element is (a frozen module array only, `types::Fact::elem`).
    elem: Option<Box<Fact>>,
    /// J87: passed through from a key no round has assigned yet (`types::Fact::top`).
    top: bool,
    /// J87: nullability (`types::Fact::{match_, nn, no_null, no_undef, is_null, is_undef}`).
    is_match: bool,
    nn: Option<Box<Fact>>,
    no_null: bool,
    no_undef: bool,
    is_null: bool,
    is_undef: bool,
    /// J103-U2: always a `_JsBigInt` itself (`types::Fact::big`); set only with `is_bigint`.
    is_big: bool,
    /// J103-U2: always a `_JsBigInt` or a subclass of it (`types::Fact::bigint`).
    is_bigint: bool,
    /// J103-U3: always a `dict` itself (`types::Fact::dict_`).
    is_dict: bool,
    /// J103-U3: a number `Number.isFinite` is true of (`types::Fact::finite`).
    is_finite: bool,
    /// J103-U3: a hoisted callback (`hoisted_arrow`): what every call of it returns (the meet of
    /// its `return`s, `undefined` when it can run off its end). Read only by the call it is an
    /// argument of (`.map`); never part of the value's own fact.
    returns: Option<Box<Fact>>,
}

impl Py {
    fn new(code: impl Into<String>, prec: u8) -> Self {
        Py {
            code: code.into(),
            prec,
            ..Py::default()
        }
    }
    fn atom(code: impl Into<String>) -> Self {
        Py::new(code, ATOM)
    }
    fn boolean(code: impl Into<String>, prec: u8) -> Self {
        Py {
            is_bool: true,
            ..Py::new(code, prec)
        }
    }
    /// J87: what is proven about this value.
    fn fact(&self) -> Fact {
        if self.top {
            return Fact::top();
        }
        Fact {
            str_: self.is_str,
            num: self.is_num && self.is_double,
            f64: self.is_f64 && self.is_num && self.is_double,
            bool_: self.is_bool,
            list: self.is_list,
            map: self.is_map,
            int_: self.is_int && self.is_num && self.is_double,
            idx: self.is_idx && self.is_int && self.is_num && self.is_double,
            regex: self.is_regex,
            gregex: self.is_gregex,
            match_: self.is_match,
            tuple: self.tuple.clone(),
            elem: self.elem.clone(),
            own: self.own,
            top: false,
            nn: self.nn.clone(),
            no_null: self.no_null,
            no_undef: self.no_undef,
            is_null: self.is_null,
            is_undef: self.is_undef,
            big: self.is_big && self.is_bigint,
            bigint: self.is_bigint,
            dict_: self.is_dict,
            finite: self.is_finite,
        }
    }

    /// J87: this value with `fact` proven too (None: the optimistic first round, everything).
    fn with_fact(mut self, fact: Option<&Fact>) -> Py {
        match fact {
            None | Some(Fact { top: true, .. }) => {
                self.top = true;
                self.is_str = true;
                self.is_num = true;
                self.is_f64 = true;
                self.is_double = true;
                self.is_bool = true;
                self.is_list = true;
                self.is_map = true;
                self.is_int = true;
                self.is_idx = true;
                self.is_regex = true;
                self.is_gregex = true;
                self.own = true;
                self.is_big = true;
                self.is_bigint = true;
                self.is_dict = true;
                self.is_finite = true;
            }
            Some(f) => {
                self.is_str |= f.str_;
                if f.num {
                    self.is_num = true;
                    self.is_double = true;
                }
                if f.f64 {
                    self.is_num = true;
                    self.is_double = true;
                    self.is_f64 = true;
                }
                self.is_bool |= f.bool_;
                self.is_list |= f.list;
                self.is_map |= f.map;
                if f.int_ {
                    self.is_num = true;
                    self.is_double = true;
                    self.is_int = true;
                }
                if f.idx {
                    self.is_num = true;
                    self.is_double = true;
                    self.is_int = true;
                    self.is_idx = true;
                }
                self.is_regex |= f.regex;
                self.is_gregex |= f.gregex;
                self.is_big |= f.big;
                self.is_bigint |= f.bigint || f.big;
                self.is_dict |= f.dict_;
                self.is_finite |= f.finite;
                self.own |= f.own;
                self.is_match |= f.match_;
                self.no_null |= f.no_null;
                self.no_undef |= f.no_undef;
                self.is_null |= f.is_null;
                self.is_undef |= f.is_undef;
                if f.tuple.is_some() {
                    self.tuple = f.tuple.clone();
                }
                if f.elem.is_some() {
                    self.elem = f.elem.clone();
                }
                if f.nn.is_some() {
                    self.nn = f.nn.clone();
                }
            }
        }
        self
    }

    /// J87: the facts both `self` and `other` prove, on `code` (a value that is one of the two).
    fn meet_into(&self, other: &Py, code: Py) -> Py {
        let both = self.fact().meet(&other.fact());
        Py {
            is_bool: both.bool_,
            is_num: self.is_num && other.is_num,
            is_double: self.is_double && other.is_double,
            is_f64: both.f64,
            is_str: both.str_,
            is_list: both.list,
            is_map: both.map,
            is_int: both.int_,
            is_idx: both.idx,
            is_regex: both.regex,
            is_gregex: both.gregex,
            own: both.own,
            tuple: both.tuple,
            elem: both.elem,
            top: both.top,
            is_match: both.match_,
            nn: both.nn,
            no_null: both.no_null,
            no_undef: both.no_undef,
            is_null: both.is_null,
            is_undef: both.is_undef,
            is_dict: both.dict_,
            is_finite: both.finite,
            ..code
        }
    }

    fn at(&self, min: u8) -> String {
        if self.prec < min {
            format!("({})", self.code)
        } else {
            self.code.clone()
        }
    }
}

/// J91-3 (#341): what `x.push(...)`, `x.set(k, v)` or `x.add(v)` (`args` lowered) proves `x` holds
/// once it ran: `x` is what the method needs (a list, a Map), still `own` as far as this use goes,
/// holding the shallow facts of what was put in (a spread puts in anything). A Map's key drops `f64`
/// (`-0` is stored as `0`) and a Set keeps only `str` (a `str` item is itself; a number's tag may
/// not be). None: any other method.
fn fill_fact(method: &str, args: &[Py], spread: bool) -> Option<Fact> {
    // An optimistic argument (`Py::top`) puts in "anything" for now: its `fact()` is `Fact::top`,
    // the identity of the meet, as every optimistic value is until a later round knows it.
    match method {
        "push" => {
            let elem = if spread || args.is_empty() {
                None
            } else {
                let mut facts = args.iter().map(|a| a.fact().shallow());
                let first = facts.next()?;
                Some(Box::new(facts.fold(first, |acc, f| acc.meet(&f))))
            };
            Some(Fact {
                list: true,
                own: true,
                elem,
                ..Fact::default()
            })
        }
        "set" => {
            let elem = match args {
                [k, v] if !spread => {
                    let key = if k.top {
                        Fact::top()
                    } else {
                        Fact {
                            f64: false,
                            ..k.fact().shallow()
                        }
                    };
                    Some(Box::new(Fact {
                        list: true,
                        tuple: Some(vec![key, v.fact().shallow()]),
                        ..Fact::default()
                    }))
                }
                _ => None,
            };
            Some(Fact {
                map: true,
                own: true,
                elem,
                ..Fact::default()
            })
        }
        "add" => {
            let elem = match args {
                [v] if !spread && v.top => Some(Box::new(Fact::top())),
                [v] if !spread && v.is_str => Some(Box::new(Fact::str_())),
                _ => None,
            };
            Some(Fact {
                own: true,
                elem,
                ..Fact::default()
            })
        }
        _ => None,
    }
}

/// J91-3 (#341): what a sealed binding of the `own` value `fact` keeps: its flags, `own`, and what
/// it holds, each element shallow (an element is a value other reads can reach and change; a Map's
/// entry is a fresh `[key, value]` pair per iteration, so the pair's length stays, each side
/// shallow).
fn sealed_fact(fact: &Fact) -> Fact {
    let elem = fact.elem.as_deref().map(|e| {
        Box::new(match (&e.tuple, fact.map) {
            (Some(pair), true) if pair.len() == 2 && !e.top => Fact {
                tuple: Some(pair.iter().map(Fact::shallow).collect()),
                ..e.shallow()
            },
            _ => e.shallow(),
        })
    });
    Fact {
        own: true,
        elem,
        ..fact.shallow()
    }
}

/// J91-3 (#341): what a builtin method's answer is, read from what its receiver or argument holds:
/// `m.get(k)` of a Map whose entries are proven `[K, V]` pairs is a `V` or `undefined`; `s.match(re)`
/// of a `g` regex is `null` or a fresh list of `str`s (`_js_m_match`: every match's text through
/// `_js_from_units`, a `str`, or `None` when there is none). None: nothing beyond the method's `Ret`.
fn contents_fact(method: &str, receiver: &Py, args: &[Fact]) -> Option<Fact> {
    match method {
        "get" if receiver.is_map && !receiver.top && args.len() == 1 => {
            let entry = receiver.elem.as_deref()?;
            if entry.top {
                // No entry was ever set: `get` answers `undefined`.
                return Some(Fact {
                    is_undef: true,
                    ..Fact::default()
                });
            }
            let value = entry.tuple.as_ref().filter(|t| t.len() == 2)?[1].shallow();
            Some(value.meet(&Fact {
                is_undef: true,
                ..Fact::default()
            }))
        }
        // J94-4P: `s.split(sep)` of a proven `str` by a proven `str` (no regex: a group may split
        // out `undefined`) is a fresh list of exact `str`s: `_js_m_split` answers `str.split` of
        // the `str` (or of its UTF-16 view), `list()` of it, or each part through
        // `_js_from_units`, each an exact `str`.
        "split"
            if receiver.is_str
                && !receiver.top
                && args.len() == 1
                && args[0].str_
                && !args[0].top =>
        {
            Some(Fact {
                list: true,
                own: true,
                elem: Some(Box::new(Fact::str_())),
                ..Fact::default()
            })
        }
        // J94-5P (G6-13): `xs.slice(a, b)` of a proven list is a fresh list of the receiver's own
        // elements (`_js_m_slice` answers `items[lo:hi]` of the list it was handed), so what the
        // receiver's elements are proven to be its elements are too; `.join(sep)` of it is then
        // `_js_list_join`, as of any proven list.
        "slice" if receiver.is_list && !receiver.top && args.len() <= 2 => Some(Fact {
            list: true,
            own: true,
            elem: receiver.elem.clone(),
            ..Fact::default()
        }),
        "match" if args.len() == 1 && args[0].gregex && !args[0].top => Some(Fact {
            nn: Some(Box::new(Fact {
                list: true,
                own: true,
                elem: Some(Box::new(Fact::str_())),
                ..Fact::default()
            })),
            no_undef: true,
            ..Fact::default()
        }),
        _ => None,
    }
}

/// What a builtin method is known to return.
#[derive(Clone, Copy, PartialEq)]
enum Ret {
    Bool,
    Str,
    /// Always a number (never `undefined`).
    Num,
    /// J87: always a `list` (the helper raises on any receiver it would not return one for).
    List,
    /// J87: `None` or a match array (`_js_m_exec`).
    Match,
    Any,
}

/// Methods the subset accepts, with the argument counts each takes and which argument (if any)
/// is a callback that must be an inline arrow.
const METHODS: &[(&str, usize, usize, Option<usize>, Ret)] = &[
    // name, min args, max args, callback index, what it returns
    ("has", 1, 1, None, Ret::Bool),
    ("get", 1, 1, None, Ret::Any),
    ("set", 2, 2, None, Ret::Any),
    ("add", 1, 1, None, Ret::Any),
    ("includes", 1, 1, None, Ret::Bool),
    // J103-U6 (B1a): an optional position (`endsWith`: an optional end).
    ("startsWith", 1, 2, None, Ret::Bool),
    ("split", 1, 1, None, Ret::List),
    ("test", 1, 1, None, Ret::Bool),
    ("every", 1, 1, Some(0), Ret::Bool),
    ("some", 1, 1, Some(0), Ret::Bool),
    ("find", 1, 1, Some(0), Ret::Any),
    ("map", 1, 1, Some(0), Ret::List),
    ("push", 1, usize::MAX, None, Ret::Any),
    ("slice", 0, 2, None, Ret::Any),
    ("join", 0, 1, None, Ret::Str),
    ("sort", 0, 1, Some(0), Ret::List),
    ("entries", 0, 0, None, Ret::List),
    // J86 (the fact-file codec).
    ("codePointAt", 0, 1, None, Ret::Any),
    ("indexOf", 1, 2, None, Ret::Num),
    ("lastIndexOf", 1, 2, None, Ret::Num),
    ("padStart", 1, 2, None, Ret::Str),
    ("padEnd", 1, 2, None, Ret::Str),
    ("repeat", 1, 1, None, Ret::Str),
    ("toLowerCase", 0, 0, None, Ret::Str),
    ("toUpperCase", 0, 0, None, Ret::Str),
    ("replace", 2, 2, None, Ret::Str),
    ("exec", 1, 1, None, Ret::Match),
    ("reverse", 0, 0, None, Ret::List),
    ("pop", 0, 0, None, Ret::Any),
    ("filter", 1, 1, Some(0), Ret::List),
    ("toString", 0, 1, None, Ret::Str),
    // J87-3 (#316 G1: jobbudget).
    ("splice", 1, usize::MAX, None, Ret::List),
    ("reduce", 1, 2, Some(0), Ret::Any),
    // J88-2 (#316 G2: eventlog, tokenledger, storage/logsegment).
    ("endsWith", 1, 2, None, Ret::Bool),
    ("trim", 0, 0, None, Ret::Str),
    ("values", 0, 0, None, Ret::List),
    ("subarray", 0, 2, None, Ret::Any),
    // J89-2 (#316 G3: memory/usage, memory/retrieval).
    ("toFixed", 0, 1, None, Ret::Str),
    ("match", 1, 1, None, Ret::Any),
    ("charCodeAt", 0, 1, None, Ret::Num),
    // J89-4a (#316 G3 U2: memory/store).
    ("forEach", 1, 1, Some(0), Ret::Any),
    ("keys", 0, 0, None, Ret::List),
    ("copyWithin", 2, 3, None, Ret::List),
    // J90-2 (#316 G4: storage/hotindex).
    ("delete", 1, 1, None, Ret::Bool),
    // J90-3 (#316 G4: storage/retention): `Buffer.prototype.equals`.
    ("equals", 1, 1, None, Ret::Bool),
    // J93-3 (#316 G5: shiftworkcore): `Array.prototype.flatMap`, depth 1.
    ("flatMap", 1, 1, Some(0), Ret::List),
    // J95-4 (#316 G7: touch/repo, G7-4): `String.prototype.normalize`, NFC only (the runtime
    // refuses any other form); Node's answer where CPython's Unicode tables are older.
    ("normalize", 0, 1, None, Ret::Str),
    // J103-U6 (B3): `unshift` (the new length), `Map` / `Set` `clear`, `matchAll` of a `g` regex
    // (only as a for-of's iterable or an array spread: `call`), `replaceAll` of a string by a
    // string, `toExponential()` with no digits argument.
    ("unshift", 0, usize::MAX, None, Ret::Num),
    ("clear", 0, 0, None, Ret::Any),
    ("matchAll", 1, 1, None, Ret::List),
    ("replaceAll", 2, 2, None, Ret::Str),
    ("toExponential", 0, 0, None, Ret::Str),
];

/// J86-R finding 3: every method a builtin prototype the subset can reach carries (String, Array,
/// Map, Set, RegExp, Number, Function, Object.prototype), whether or not `METHODS` can call it. A
/// member with one of these names, or a name a compiled or adapter class declares as a method, is
/// CALLABLE, and may only be named as the callee of a direct call: read as a value it is a function
/// in JS (`this` unbound on a later call, identical on every read) and something else in Python (a
/// fresh bound method, or `undefined`). ts2py has no type checker, so the name decides, on every
/// receiver: a refusal is the side that cannot be wrong. `length` and `size` are data, not here.
#[rustfmt::skip]
const JS_METHOD_NAMES: &[&str] = &[
    // String.prototype (Annex B's HTML methods included: they are functions in Node too).
    "anchor", "at", "big", "blink", "bold", "charAt", "charCodeAt", "codePointAt", "concat",
    "endsWith", "fixed", "fontcolor", "fontsize", "includes", "indexOf", "isWellFormed",
    "italics", "lastIndexOf", "link", "localeCompare", "match", "matchAll", "normalize", "padEnd",
    "padStart", "repeat", "replace", "replaceAll", "search", "slice", "small", "split",
    "startsWith", "strike", "sub", "substr", "substring", "sup", "toLocaleLowerCase",
    "toLocaleUpperCase", "toLowerCase", "toUpperCase", "toWellFormed", "trim", "trimEnd",
    "trimLeft", "trimRight", "trimStart",
    // Array.prototype.
    "copyWithin", "entries", "every", "fill", "filter", "find", "findIndex", "findLast",
    "findLastIndex", "flat", "flatMap", "forEach", "join", "keys", "map", "pop", "push", "reduce",
    "reduceRight", "reverse", "shift", "some", "sort", "splice", "toReversed", "toSorted",
    "toSpliced", "unshift", "values", "with",
    // Map.prototype and Set.prototype.
    "add", "clear", "delete", "difference", "get", "has", "intersection", "isDisjointFrom",
    "isSubsetOf", "isSupersetOf", "set", "symmetricDifference", "union",
    // RegExp.prototype, Number.prototype, Function.prototype.
    "compile", "exec", "test", "toExponential", "toFixed", "toPrecision", "apply", "bind", "call",
    // Object.prototype.
    "__defineGetter__", "__defineSetter__", "__lookupGetter__", "__lookupSetter__", "constructor",
    "hasOwnProperty", "isPrototypeOf", "propertyIsEnumerable", "toLocaleString", "toString",
    "valueOf",
    // J90-3: Buffer.prototype's `equals` (a Uint8Array method the subset now calls).
    "equals",
];

/// J103-U3: `xs.sort(...)` answers `xs` itself, reordered: what every element of a proven list is
/// still holds of the answer (not `own`: the binding reaches the same list).
fn sorted_in_place(receiver: &Py, result: Py) -> Py {
    match &receiver.elem {
        Some(e) if receiver.is_list && !receiver.top && !e.top => Py {
            elem: Some(e.clone()),
            ..result
        },
        _ => result,
    }
}

/// J103-U3: what a callback's element parameter is bound to over `receiver`: optimistic under an
/// optimistic receiver (a round that has not proven it yet must not pin "nothing proven" on the
/// parameter: facts only shrink), what every element of a proven list is when that is proven
/// (`Fact::elem`, each element shallow), else nothing.
fn element_param(receiver: &Py) -> Fact {
    if receiver.top {
        return Fact::top();
    }
    match &receiver.elem {
        Some(e) if receiver.is_list && !e.top => e.shallow(),
        _ => Fact::default(),
    }
}

/// J103-U3: the runtime's `_JS_OBJECT_PROTO_NAMES`: the names a plain object inherits from
/// `Object.prototype`. `_js_get` refuses a read of one a `dict` does not own (`_js_inherited`), so a
/// dict-proven read keeps `_js_get` for these keys.
const OBJECT_PROTO_NAMES: &[&str] = &[
    "__proto__",
    "__defineGetter__",
    "__defineSetter__",
    "__lookupGetter__",
    "__lookupSetter__",
    "constructor",
    "hasOwnProperty",
    "isPrototypeOf",
    "propertyIsEnumerable",
    "toLocaleString",
    "toString",
    "valueOf",
];

/// J103-U3: `obj.key` / `obj['key']` of a value proven `type(obj) is dict` (`types::Fact::dict_`),
/// `key` a literal that names no `Object.prototype` member: the dict's own value or `undefined`,
/// which is `_js_get`'s first branch for exactly that pair (`dict`, `str`). A receiver that is a
/// name is read as `(o["k"] if "k" in o else _JS_UNDEFINED)` (no method call: under mypyc the
/// generic `.get` costs more than the two lookups), anything else as `o.get("k", _JS_UNDEFINED)`.
fn dict_read(object: &Py, key: &str) -> Option<Py> {
    if !object.is_dict || object.top || OBJECT_PROTO_NAMES.contains(&key) {
        return None;
    }
    let k = py_str(key);
    Some(if is_name(&object.code) {
        let o = &object.code;
        Py::atom(format!("({o}[{k}] if {k} in {o} else _JS_UNDEFINED)"))
    } else {
        Py::atom(format!("{}.get({k}, _JS_UNDEFINED)", object.at(ATOM)))
    })
}

/// J103-UM1: `await` of a kept function where the caller is neither kept nor a boundary.
const KEPT_IN_ERASED_REFUSAL: &str = "await of a kept async function in an erased function (give the caller an async_kept or an async_boundary row)";

/// J103-UM5: the same, for a kept export of another compiled module: UM1's sentence, naming it.
fn kept_import_in_erased(module: &str) -> String {
    format!(
        "await of a kept async function of {module} in an erased function (give the caller an async_kept or an async_boundary row)"
    )
}

/// J103-UM5: a kept export re-exported: the module that awaits it must import it from the module
/// its row names, where the compiler sees the row.
const KEPT_RE_EXPORT_REFUSAL: &str = "re-export of a kept async function (a module that awaits it imports it from the module that declares it)";

/// J103-UM5: the private Python name of a kept body whose TypeScript name is public: `py` is the
/// name the function or method would have had. ONE convention for functions and methods (J103-UM4
/// uses it for `private` methods).
pub fn kept_py_name(py: &str) -> String {
    format!("_js_kept_{py}")
}

/// J103-UM1: a kept function called but not awaited (held, returned, or called from sync code).
const KEPT_UNAWAITED_REFUSAL: &str = "call of a kept async function anywhere but as the operand of await in a kept or boundary function";

/// J103-UM1: `await` of a kept function where the lowering writes a lambda (`&&`, `||`, `??`).
const KEPT_IN_LAMBDA_REFUSAL: &str =
    "await of a kept async function inside &&, || or ?? (await it in its own statement)";

/// J103-UM2: `await` of an erased async call where every `await` is a real one.
const CONCURRENT_ERASED_AWAIT_REFUSAL: &str = "await of an erased async call in a kept function that runs work at once (Python finishes it before any other task moves, Node interleaves its awaits: give it an async_kept row)";

/// J103-UM2: `await` where the lowering writes a lambda, in a kept function that runs work at once.
const CONCURRENT_IN_LAMBDA_REFUSAL: &str = "await inside &&, || or ?? in a kept function that runs work at once (await it in its own statement)";

/// J103-UM2: a promise (a combinator, a `.then` chain) that nothing observes.
const PROMISE_UNOBSERVED_REFUSAL: &str = "promise that is not awaited, combined, chained or held in a const (Node reports a rejection nobody observes, Python does not)";

/// J103-UM2: a promise held in a `const` read where it is not observed.
const PROMISE_LOCAL_READ_REFUSAL: &str =
    "promise held in a const read anywhere but where it is awaited, combined or chained";

/// J103-UM2: a promise held in a `const` that something could leave or wait before observing.
const PROMISE_LOCAL_LATE_REFUSAL: &str = "promise held in a const and not awaited, combined or chained in its own block before the function waits or leaves (an await, return, throw, break or continue, or its end): a rejection there would go unobserved";

/// J103-UM2: `Promise.any`.
const PROMISE_ANY_REFUSAL: &str = "Promise.any (AggregateError is not in the subset)";

/// J103-UM2: `Promise.race` that could never settle, or over members the compiler cannot count.
const PROMISE_RACE_REFUSAL: &str =
    "Promise.race over anything but a non-empty array literal (an empty one never settles)";

/// J103-UM2: an async arrow in a kept function where it is not a const, a handler or a callback.
const KEPT_ASYNC_ARROW_REFUSAL: &str = "async arrow function anywhere but a const, a promise handler or the .map callback of a combinator in a kept function";

/// J103-C1: the refusal of `Promise` (a construction, a static call, the name as a value).
const PROMISE_REFUSAL: &str = "Promise (each async call is awaited where it is made)";

/// J103-UM3: an async arrow handed to a registration adapter where no `[[async_callback]]` row
/// names the parameter.
const HOST_CALLBACK_SLOT_REFUSAL: &str = "async arrow function handed to a registration adapter at a parameter no async_callback row names";

/// J103-UM3: a host callback the lowering cannot define before its statement.
const HOST_CALLBACK_PLACE_REFUSAL: &str = "host callback inside a callback argument or outside a function (register it in a function body)";

/// J103-UM3: what an `[[async_callback]]` parameter is handed must be awaitable on the host's loop.
const HOST_CALLBACK_VALUE_REFUSAL: &str = "host callback that is not an async arrow, an async arrow held in a const or a kept async function (the host awaits what it is handed)";

/// J103-UM3: an async arrow a `const` of a non-kept function holds for a host callback.
const HOST_ARROW_READ_REFUSAL: &str = "async arrow held for a host callback read anywhere but as a host callback, the callee of await or a Promise-callable argument of a kept call in a kept body";

/// J103-UM3: a Promise-callable binding a kept function hands on: it may hold an `async def`.
const KEPT_BINDING_ESCAPE_REFUSAL: &str = "Promise-callable binding handed on from a kept function to anything but a kept call (an erased callee would call it without awaiting the coroutine)";

/// J103-UM4: a held field (a Promise-callable binding a class keeps for its kept methods) read
/// anywhere else.
const HELD_FIELD_REFUSAL: &str = "member holding a Promise-callable binding for a class's kept methods read anywhere but in those kept methods (elsewhere it would be called without awaiting the coroutine)";

/// J103-C1: the refusal of an async arrow (a module `const`, a callback, a local).
const ASYNC_ARROW_REFUSAL: &str = "async arrow function (declare an async function instead)";

/// J103-C1: the refusal of a binding annotated `Promise<T>`.
const PROMISE_TYPED_REFUSAL: &str =
    "Promise-typed binding (an async call is awaited where it is made)";

/// J103-C1: the refusal of an async member (`ModuleCtx::async_members`) read but not called.
const ASYNC_MEMBER_REFUSAL: &str =
    "async member read as a value (it may only be called, as the operand of await)";

/// J103-CX: the refusal of a Promise-callable binding (`Lowerer::async_locals`) read as a value
/// where no `async_read_ok` place allows it.
const ASYNC_BINDING_REFUSAL: &str =
    "Promise-callable binding read as a value (it may only be called, as the operand of await)";

/// J103-CX: the refusal of an object type, written inside a body, with a member answering a
/// `Promise` that no module-level declaration of the call names (`async_members`).
const INLINE_ASYNC_REFUSAL: &str =
    "async member of an object type written inside a function (declare the type at module level)";

/// Static calls on a builtin namespace: object, method, helper, min args, max args, returns.
const STATIC_CALLS: &[(&str, &str, &str, usize, usize, Ret)] = &[
    ("Array", "isArray", "_js_is_array", 1, 1, Ret::Bool),
    (
        "Number",
        "isInteger",
        "_js_number_is_integer",
        1,
        1,
        Ret::Bool,
    ),
    ("JSON", "stringify", "_js_json_stringify", 1, 1, Ret::Any),
    // J86 (the fact-file codec).
    ("Number", "isNaN", "_js_number_is_nan", 1, 1, Ret::Bool),
    ("Math", "floor", "_js_floor", 1, 1, Ret::Num),
    ("Math", "abs", "_js_abs", 1, 1, Ret::Num),
    ("Math", "max", "_js_max", 0, usize::MAX, Ret::Num),
    ("Math", "min", "_js_min", 0, usize::MAX, Ret::Num),
    ("Object", "keys", "_js_object_keys", 1, 1, Ret::Any),
    ("Object", "entries", "_js_object_entries", 1, 1, Ret::Any),
    ("Object", "freeze", "_js_freeze", 1, 1, Ret::Any),
    (
        "Object",
        "getPrototypeOf",
        "_js_get_prototype_of",
        1,
        1,
        Ret::Any,
    ),
    (
        "String",
        "fromCodePoint",
        "_js_from_code_point",
        0,
        usize::MAX,
        Ret::Str,
    ),
    // J87-3 (#316 G1: pricing, jobbudget).
    ("JSON", "parse", "_js_json_parse", 1, 1, Ret::Any),
    (
        "Number",
        "isFinite",
        "_js_number_is_finite",
        1,
        1,
        Ret::Bool,
    ),
    ("Math", "trunc", "_js_trunc", 1, 1, Ret::Num),
    // J87-3F (#316 G1: own-key price lookups).
    ("Object", "hasOwn", "_js_object_has_own", 2, 2, Ret::Bool),
    (
        "Object",
        "fromEntries",
        "_js_object_from_entries",
        1,
        1,
        Ret::Any,
    ),
    // J88-2 (#316 G2). `JSON.stringify` with a replacer or a space goes to its own helper.
    ("Date", "now", "_js_now", 0, 0, Ret::Num),
    (
        "Object",
        "assign",
        "_js_object_assign",
        1,
        usize::MAX,
        Ret::Any,
    ),
    // J103-U6 (B2): deterministic builtin functions, each its runtime helper.
    (
        "String",
        "fromCharCode",
        "_js_from_char_code",
        0,
        usize::MAX,
        Ret::Str,
    ),
    (
        "Number",
        "isSafeInteger",
        "_js_number_is_safe_integer",
        1,
        1,
        Ret::Bool,
    ),
    ("Object", "is", "_js_object_is", 2, 2, Ret::Bool),
    // J103-UX2 (e4, audit B2e): `Array.from(items, mapFn?)`.
    ("Array", "from", "_js_array_from", 1, 2, Ret::Any),
    // `Number.parseInt` is the global `parseInt` itself (the same function object in JS).
    ("Number", "parseInt", "_js_parse_int", 1, 2, Ret::Num),
    ("Math", "fround", "_js_fround", 1, 1, Ret::Num),
];

/// Global functions (J86): name, helper, min args, max args, returns.
const GLOBAL_CALLS: &[(&str, &str, usize, usize, Ret)] = &[
    ("BigInt", "_js_bigint", 1, 1, Ret::Any),
    ("Number", "_js_number", 0, 1, Ret::Num),
    ("String", "_js_str", 1, 1, Ret::Str),
    ("parseInt", "_js_parse_int", 1, 2, Ret::Num),
];

fn returned(ret: Ret, code: String) -> Py {
    Py {
        is_bool: ret == Ret::Bool,
        is_str: ret == Ret::Str,
        is_num: ret == Ret::Num,
        is_double: ret == Ret::Num,
        is_list: ret == Ret::List,
        is_match: ret == Ret::Match,
        ..Py::atom(code)
    }
}

/// What one compiled module exports, as another compiled module imports it (J86).
#[derive(Clone, Default)]
pub struct ModuleExports {
    /// The Python module name (the TypeScript file's stem).
    pub py_module: String,
    /// Source name -> (Python name, is a class).
    pub names: HashMap<String, (String, bool)>,
    /// J89-4a: the module's generator functions (`function*`), by source name.
    pub generators: HashSet<String>,
    /// J89-5: the data fields each named object type declares (`types::TypeDecls::fields`), so a
    /// module that imports the type (`import { type Pool }`) reads `pool.facts` as the data field
    /// the declaring module reads it as.
    pub type_fields: BTreeMap<String, BTreeSet<String>>,
    /// J91-3 (#341): per exported function, what a call of it from another module proves of its
    /// answer: what every return of the body that call runs proved (`Lowerer::export_rets`), from
    /// the previous round of the whole compile (`lib.rs`). Empty in the first round.
    pub rets: HashMap<String, Fact>,
    /// J94-8: the module's classes that extend `Error`, directly or through another Error class
    /// (one it declares, or one it imports from a compiled module of the call), by source name.
    /// A module importing one may extend it in turn (`class InstallError extends SkillFileError`).
    pub error_classes: HashSet<String>,
    /// J103-C1: the module's `async function`s, by source name (`async_names`). A module
    /// importing one must await every call of it, as this module must (SUBSET.md, *Async
    /// functions*).
    pub asyncs: HashSet<String>,
    /// J103-UM5 (owner ruling 2026-12-13): the module's EXPORTED functions an `[[async_kept]]` row
    /// names, by source name -> the private Python name of the kept body (`kept_py_name`). A
    /// module importing one imports that name and awaits it for real.
    pub kept: HashMap<String, String>,
    /// J103-U5: each name the module binds to a class (its own, or imported from a compiled
    /// module or a class adapter row), by key (`class_keys`).
    pub class_keys: BTreeMap<String, String>,
    /// J103-U5: each module-level function's declared return type (`fn_decls`).
    pub fn_decls: HashMap<String, DeclTy>,
}

/// J94-8: each top-level class of `program` that extends a plain name: (the class, that name,
/// and where the name is imported from when it is: the resolved module path and the name that
/// module exports). `lib.rs` closes `ModuleExports::error_classes` over these.
pub fn class_bases(
    program: &Program<'_>,
    path: &str,
) -> Vec<(String, String, Option<(String, String)>)> {
    let mut imported: HashMap<String, (String, String)> = HashMap::new();
    for stmt in &program.body {
        let Statement::ImportDeclaration(i) = stmt else {
            continue;
        };
        if i.import_kind.is_type() {
            continue;
        }
        let (Some(spec), Some(specifiers)) = (i.source.value.as_str(), &i.specifiers) else {
            continue;
        };
        let Some(target) = resolve_specifier(path, spec) else {
            continue;
        };
        for s in specifiers {
            if let ImportDeclarationSpecifier::ImportSpecifier(s) = s
                && !s.import_kind.is_type()
            {
                imported.insert(
                    s.local.name.to_string(),
                    (target.clone(), s.imported.name().to_string()),
                );
            }
        }
    }
    let mut out = Vec::new();
    for stmt in &program.body {
        let decl = match stmt {
            Statement::ExportDeclaration(e) => Some(&e.declaration),
            _ => stmt.as_declaration(),
        };
        let Some(Declaration::ClassDeclaration(c)) = decl else {
            continue;
        };
        let (Some(id), Some(h)) = (&c.id, &c.heritage) else {
            continue;
        };
        if let Expression::Identifier(base) = strip(&h.expression) {
            let base = base.name.to_string();
            let from = imported.get(&base).cloned();
            out.push((id.name.to_string(), base, from));
        }
    }
    out
}

/// Everything about the other modules of a multi-module compile a module needs (J86).
#[derive(Clone, Default)]
pub struct ModuleCtx {
    /// This module's path, as printed (`src/memory/factfile.ts`).
    pub path: String,
    /// Every compiled module, by its normalised `.ts` path.
    pub modules: HashMap<String, ModuleExports>,
    /// Method names declared by any class in any compiled module, and by the adapter classes.
    pub class_methods: HashSet<String>,
    /// J103-C1: member names a call of which is an async call, in any compiled module
    /// (`async_members`): async methods, and members typed as a function answering a `Promise`.
    /// A call `x.name(...)` must be the operand of `await` whatever `x` is.
    pub async_members: HashSet<String>,
    /// J103-C1: type aliases of a function type answering a `Promise`, in any compiled module
    /// (`types::TypeDecls::promise_fns`), so a module importing the type sees it.
    pub promise_fns: HashSet<String>,
    /// J103-CX (review F6): the names of the sync methods of every compiled class and adapter
    /// class (`sync_methods`), which a declared sync-function property may still hold.
    pub sync_methods: HashSet<String>,
    /// J103-CX: per module-level function and class (its constructor) of any compiled module, by
    /// name, which parameters are annotated Promise-callable (`promise_params`): the places a
    /// Promise-callable binding may be passed on. A name two modules declare differently keeps
    /// only the parameters both annotate so.
    pub promise_params: HashMap<String, Vec<bool>>,
    /// Where the hand-written adapters are imported from (`._ts2py_adapters`).
    pub adapter_module: String,
    /// #337: the host's adapter rows (`host.rs`).
    pub adapters: std::sync::Arc<AdapterTable>,
    /// J90-2: the compiled modules this one imports that import it back, directly or not (an
    /// import cycle, as `hotindex.ts` and `memory/store.ts` are). Their names are imported at
    /// the END of the Python module (`late_imports`), when every name of this one is bound.
    pub cyclic_imports: HashSet<String>,
    /// G8-2 (J96-X): this module's Python names a `[[rebound]]` row names. A call of one from
    /// this module runs its guarded entry by name (read from the module's globals at call time),
    /// never its typed body, and proves nothing of its answer: a hand-written shim may have
    /// rebound it.
    pub rebound: HashSet<String>,
    /// J103-U4: this module's classes a `[[python_args]]` row names (source name -> the docstring
    /// the row gives): constructed as CPython constructs an exception (`_JsPyArgsError`).
    pub python_args: HashMap<String, Option<String>>,
    /// J103-U5 (row 4): the class method names a property READ in this module is held to (`lib.rs`:
    /// the adapter classes', this module's, and the exported classes' of the compiled modules it
    /// imports, directly or not); `None`: every class's (`class_methods`).
    pub read_methods: Option<HashSet<String>>,
    /// J103-U5 (rows 3 and 5): every class of the call's compiled modules and of the modules its
    /// class adapter rows name, by key (`<module>#<Class>`).
    pub class_infos: BTreeMap<String, ClassInfo>,
    /// J103-U5 (row 5): (class name, method) where some class of those, extending that name
    /// directly or not (by name), declares the method async: an instance typed by that class may
    /// be one whose method answers a Promise.
    pub async_overrides: HashSet<(String, String)>,
    /// J103-UX2 (e5): each function adapter row's declared return type, read from its TypeScript
    /// module when that file can be read (`lib.rs`, `class_registry`), as (module, name).
    pub adapter_fn_decls: HashMap<(String, String), DeclTy>,
    /// J103-UX3 (M2): the host file has an `[[async_kept]]` row: some caller may hand an
    /// `async def` where the TypeScript takes a Promise-callable.
    pub mixed: bool,
    /// J103-UM1: this module's top-level functions an `[[async_kept]]` row names (`async def`).
    pub kept_fns: HashSet<String>,
    /// J103-UM1: this module's top-level functions an `[[async_boundary]]` row names.
    pub boundary_fns: HashSet<String>,
    /// J103-UM1: the adapter functions an `[[async_kept]]` row names, as (module, name).
    pub kept_adapters: HashSet<(String, String)>,
    /// J103-UM3: the registration adapters an `[[async_callback]]` row names, as (module, name),
    /// and the parameters (0-based) that take a host callback.
    pub callback_adapters: HashMap<(String, String), BTreeSet<usize>>,
    /// J103-UM4: every kept METHOD of the call, as (class key `<module>#<Class>`, method): a
    /// compiled class's an `[[async_kept]]` row names `Class.method`, or an adapter class's.
    pub kept_methods: HashSet<(String, String)>,
    /// J103-UM4: the boundary methods of the call, as (class key, method).
    pub boundary_methods: HashSet<(String, String)>,
    /// J103-UM4: the kept methods declared `private`: `_js_kept_<name>` in Python, so no Python
    /// public name becomes async (mixed mode 2).
    pub private_kept: HashSet<(String, String)>,
    /// J103-UM5: this module's exported kept functions, by source name: whether a sync wrapper
    /// keeps the Python public name (`public = "boundary"`) or no public name is emitted
    /// (`public = "none"`). The kept body is `_js_kept_<name>` either way.
    pub kept_public: HashMap<String, bool>,
    /// J103-UM5: the kept PUBLIC methods of exported classes of the call, as (class key, method),
    /// with the same flag: `_js_kept_<name>` in Python, called through `_js_invoke_kept`.
    pub public_kept: HashMap<(String, String), bool>,
    /// J103-UM4: held fields, by name: the class keys whose constructor stores a parameter
    /// annotated Promise-callable there, for its kept methods to await.
    pub held_fields: HashMap<String, HashSet<String>>,
    /// J103-UM4: per class key, the constructor parameters stored into a held field.
    pub holder_params: HashMap<String, BTreeSet<usize>>,
}

/// J103-UM1: how the function body being lowered treats an `await` of a kept function.
#[derive(Clone, Copy, Default, PartialEq)]
enum AsyncMode {
    /// Erased (R1): `await` of a kept function is refused.
    #[default]
    Erased,
    /// `async def`: `await` of a kept function stays `await`.
    Kept,
    /// Erased, and `await` of a kept function is `_js_run_sync(...)`.
    Boundary,
}

/// J103-UM4: how a call `object.name(...)` dispatches when some class of the call keeps `name`.
enum Dispatch {
    /// No implementation that may answer the call is kept: an ordinary (erased) call.
    Plain,
    /// Every implementation that may answer the call is a kept method: an `async def`.
    Kept,
    /// Some are kept, some are not: refused, with this sentence.
    Mixed(String),
}

/// A class being lowered: its members as JS spells them.
#[derive(Clone, Default)]
struct ClassCtx {
    /// Fields, methods and getters this class (or a compiled base) declares.
    members: HashSet<String>,
    /// Methods only (callable as `this.m(...)`).
    methods: HashSet<String>,
}

/// J91-3 (#341): how a local is read where the read lets nothing else reach its value
/// (RULES.md, *J91-3 rules*). Any other read of a `const` local unseals it (`Assume::unsealed`).
#[derive(Clone, Copy, PartialEq)]
enum Seal {
    /// The receiver of `push` / `set` / `get` / `has` / `add`, the object of `.length` / `.size`,
    /// or a for-of's iterable: the value is read or changed in place, in a way the compiler sees.
    Use,
    /// `return x` in the body that declares `x`: the caller gets the only reference, provided no
    /// nested function that reads `x` can run after the return (`returnable`).
    Return,
    /// `f(...)`, `f` a `const` arrow, called from the body that declares it.
    Call,
}

/// What an unlabelled `break` would leave: a loop (Python's `break` does the same) or a `switch`
/// (lowered to an if-chain, so only a trailing `break` is accepted and dropped).
#[derive(Clone, Copy, PartialEq)]
enum BreakTarget {
    Loop,
    Switch,
}

pub struct Lowerer<'s> {
    src: &'s str,
    pub refusals: Vec<Refusal>,
    /// Hoisted regex constants: translated pattern and whether it has the `g` flag, in first-use order.
    regexes: Vec<(String, bool)>,
    /// Module-level source name -> Python name.
    globals: HashMap<String, String>,
    /// J87-3: source names of the Error classes visible here (an adapter `ErrorClass`, or a class
    /// declared here that extends one or `Error`), which a compiled class may extend.
    error_classes: HashSet<String>,
    /// J87-3: source names of adapter functions, which may be passed as a `.sort` comparator.
    adapter_fns: HashSet<String>,
    /// J103-UX2 (e5): the imported adapter functions whose TypeScript declares a return type
    /// (`ModuleCtx::adapter_fn_decls`), by local name.
    adapter_decls: HashMap<String, DeclTy>,
    /// J90-P2 (#337): source names of adapter functions whose row promises
    /// `Contract::CompareCodepoints`.
    codepoint_fns: HashSet<String>,
    /// J90-P6 (#337): source names bound to Node's `createHash` (`node:crypto`).
    hash_fns: HashSet<String>,
    /// J87-3: the enclosing `catch (e)` bindings, innermost last: (source name, the temporary
    /// holding what was caught). The only use accepted is rethrowing it (`throw e`).
    catch_params: Vec<(String, String)>,
    /// Python names of exported bindings.
    pub exports: Vec<String>,
    /// Local scopes, innermost last: a function's locals, then each enclosing lambda's params.
    scopes: Vec<HashSet<String>>,
    /// Python name -> the source name that claimed it, so two names never fold into one.
    owners: HashMap<String, String>,
    tmp: usize,
    /// J86: the multi-module context (other modules' exports, adapters, class methods).
    ctx: ModuleCtx,
    /// J86: source names of classes visible here (declared or imported) -> Python name.
    classes: HashMap<String, String>,
    /// J86: `from <module> import <names>` lines this module needs, by module.
    pub imports: BTreeMap<String, BTreeSet<String>>,
    /// J90-2: the same, from a module of an import cycle (`ModuleCtx::cyclic_imports`): written
    /// after the body, so the cycle imports whichever module comes first without a name unbound.
    pub late_imports: BTreeMap<String, BTreeSet<String>>,
    /// J90-2: the Python names `late_imports` binds; none may be read while the module itself is
    /// being executed (a module-level initializer, an `extends`), when it may not be bound yet.
    cyclic_py: HashSet<String>,
    /// J86: the class whose body is being lowered.
    class_ctx: Option<ClassCtx>,
    /// J103-U4: the constructor being lowered (its depth in `rets`, and whether its class extends
    /// an Error class), for `new.target.name` and a `return` of a value.
    ctor: Option<(usize, bool)>,
    /// J103-UX (review F2): the constructor being lowered is a `[[python_args]]` class's: its
    /// `this.k = v` sets `k` only where a Python subclass does not define it (`_js_init_own`).
    python_args_ctor: bool,
    /// J103-U4: lowering the arguments of a constructor's opening `super(...)`, where `this` is
    /// not bound yet.
    before_super: bool,
    /// J103-U4: the base an Error subclass's constructor opens with (`super(...)` as its first
    /// statement lowers to `<base>.__init__(self, ...)`); taken by that one call.
    super_base: Option<String>,
    /// J86: index into `scopes` where each enclosing `def` starts, innermost last, with the names
    /// it must declare `nonlocal`.
    defs: Vec<(usize, BTreeSet<String>)>,
    /// J86: what an unlabelled `break` would leave, innermost last.
    breaks: Vec<BreakTarget>,
    /// J87: this round's assumptions (`types::Assume`), and what this round observed.
    assume: Assume,
    observed: Observed,
    /// J87: the owner (the span start of the function, arrow or method) of each scope in `scopes`.
    scope_owner: Vec<u32>,
    /// J87: lowering the typed body of a module function, so its locals are keyed apart from the
    /// guarded entry's untyped body.
    typed: bool,
    /// J87: the return key of each enclosing body, innermost last (None: a closure or a method).
    rets: Vec<Option<Key>>,
    /// J87: module functions (declarations and `const` arrows), by source name.
    sigs: HashMap<String, Sig>,
    /// J87: module-level `const` bindings of a value (not an arrow).
    module_consts: HashSet<String>,
    /// J90-P: module-level `const` arrows `(v) => Object.entries(v)`, which `new Map(f(x))`
    /// reads as `new Map(Object.entries(x))`.
    entries_aliases: HashSet<String>,
    /// J89-2: module-level `let` bindings (Python module globals a function may assign).
    module_lets: HashSet<String>,
    /// J89-2: per function being lowered, the module `let`s it assigns (`global` declarations).
    global_writes: Vec<BTreeSet<String>>,
    /// J87: non-exported module `const`s bound to an array literal: frozen unless a use escapes.
    frozen: HashSet<String>,
    /// J87: the module's interfaces and type aliases.
    types: TypeDecls,
    /// J87: the data fields a binding's annotation declares, by (scope owner, source name).
    declared: HashMap<(u32, String), BTreeSet<String>>,
    /// J103-CX: the sync-function properties a binding's annotation declares (`declared_sync`).
    declared_sync: HashMap<(u32, String), BTreeSet<String>>,
    /// J103-U5: a binding's declared type (its annotation, or what its initializer declares:
    /// `decl_of`), by (scope owner, source name).
    decl_tys: HashMap<(u32, String), DeclTy>,
    /// J103-U5: an imported function's module and exported name, by local name.
    imported_from: HashMap<String, (String, String)>,
    /// J87: the call being lowered is a whole expression statement.
    statement_call: bool,
    /// J89-4a: a spread argument must be an array PROVEN a list (`a.splice(i, n, ...xs)`).
    spread_list: bool,
    /// J89-4a: lowering the body of a `function*` (a module generator function): a `yield`
    /// statement is allowed and a `return` takes no value.
    in_generator: bool,
    /// J89-4a: the `yield` statements lowered in the current generator body.
    yields: usize,
    /// J89-4a: how many `try` statements enclose the statement being lowered.
    try_depth: usize,
    /// J89-4a: the methods of the `ImportedClass` adapters this module imports.
    imported_methods: HashSet<String>,
    /// J89-4a: the generator functions this module declares or imports, by source name.
    generator_fns: HashSet<String>,
    /// J89-4a: the call being lowered is a for-of's iterable or an array spread's argument, the
    /// two places a generator function may be called.
    generator_call_ok: bool,
    /// J103-C1: the module-level names a call of which is an async call: the `async function`s
    /// this module declares or imports from a compiled module, and the adapter functions whose
    /// row says `promise = true`. Each may only be called, as the operand of `await`.
    async_fns: HashSet<String>,
    /// J103-C1: bindings (parameters, `const`s, `let`s) annotated with a function type answering
    /// a `Promise`: a call through one must be the operand of `await`; the value may be passed on.
    async_locals: HashSet<String>,
    /// J103-C1: the call that is the operand of the `await` being lowered.
    awaited_call: Option<Span>,
    /// J103-UM1: the names (module functions and imported adapters) a call of which runs a kept
    /// function: an `async def` in Python, a coroutine until awaited.
    kept_callees: HashSet<String>,
    /// J103-UM5: the kept exports of other compiled modules imported here: local name -> the
    /// module's display path.
    kept_imports: HashMap<String, String>,
    /// J103-UM1: the mode `function_body` gives the next module function it lowers.
    next_mode: AsyncMode,
    /// J103-UM1: the innermost module function in a mode other than `Erased`: its mode, its
    /// depth in `rets`, the lambdas open when it began, and the kept awaits / crossings counted.
    async_fn: Option<(AsyncMode, usize, usize, usize)>,
    /// J103-UM2: the innermost kept body runs work at once (`Assume::concurrent`, or an async
    /// arrow): every `await` in it is a real one, one loop turn as in JS (`_js_await`).
    async_concurrent: bool,
    /// J103-UM2: the module function being lowered (source name, `async`), for the observations
    /// of the concurrency fixpoint and the refusals' hint.
    cur_fn: Option<(String, bool)>,
    /// J103-UM2: expressions (by span) in a place that observes a promise: the operand of `await`,
    /// a member of a combinator's array, the receiver of `.then` / `.catch` / `.finally`, a
    /// handler's expression body, the initializer of a `const`.
    promise_slots: HashSet<Span>,
    /// J103-UM2: the kept function's `const` locals bound to a promise.
    promise_locals: HashSet<String>,
    /// J103-UM2: promise locals not yet observed in the block that declares them (name, indent,
    /// declaration).
    unconsumed: Vec<(String, usize, Span)>,
    /// J103-UM2: the kept function's `const f = async (...) => ...` locals (`async def`).
    kept_locals: HashSet<String>,
    /// J103-UX (F3, UM2 residual 3): the live-promise lists of the blocks being lowered (a block
    /// of a kept body that holds a promise in a `const`), innermost last; each promise local's
    /// list; and the next list's number.
    live_lists: Vec<String>,
    live_of: HashMap<String, String>,
    live_count: usize,
    /// J103-UM3: the imported registration adapters (local name) and their host-callback
    /// parameters (`ModuleCtx::callback_adapters`).
    callback_locals: HashMap<String, BTreeSet<usize>>,
    /// J103-UM3: this module imports a registration adapter (by name or through a namespace): a
    /// `const` of a function that is not kept may hold an async arrow for a host callback.
    registers: bool,
    /// J103-UM3: the arguments (by span) handed to a host-callback parameter.
    callback_slots: HashSet<Span>,
    /// J103-UM3: async arrows (by span) handed to a registration adapter at another parameter.
    wrong_slots: HashSet<Span>,
    /// J103-UM3: the next arrow `nested_def_with` lowers is an `async def` outside a kept body (a
    /// host callback, or an async arrow held for one).
    host_async: bool,
    /// J103-UM3: the `const` locals of a function that is not kept holding an async arrow for a
    /// host callback (each is also in `kept_locals`).
    host_arrows: HashSet<String>,
    /// J103-UM3: names (by span) handed to a Promise-callable parameter of a kept call in a kept
    /// body: an `async def` may be handed there.
    kept_args: HashSet<Span>,
    /// J103-UM3: names (by span) a kept body hands to a Promise-callable parameter or member of
    /// anything but a kept call.
    kept_escape: HashSet<Span>,
    /// J103-CX: the names and members, by span, that may be read though they are Promise-callable
    /// (`allow_async_read`): tested against `null` / `undefined` or for truth, or handed to a
    /// binding, member or parameter itself annotated Promise-callable.
    async_read_ok: HashSet<Span>,
    /// J103-UM4: the key (`<module>#<Class>`) of the class whose members are being lowered.
    cur_class: Option<String>,
    /// J103-UM4: lowering the body of a kept method of `cur_class` (where its held fields may be
    /// read).
    in_kept_method: bool,
    /// J87: frozen module constants bound to an object literal (read by member only).
    frozen_objects: HashSet<String>,
    /// J94-4P: module `const`s bound to a plain object literal (`plain_object`): a `dict` in
    /// Python whatever is done to it later (no rebinding, no prototype change in the subset).
    plain_objects: HashSet<String>,
    /// J94-7P: module `const`s, not exported, bound to a regex literal with no flag or `g`: the
    /// pattern's text and whether it is `g`, for the `replace` forms that read the pattern (G6-5,
    /// G6-16) through the name as through the literal.
    regex_consts: HashMap<String, (String, bool)>,
    /// J94-4P: the argument's code of the array literal just lowered when it is `[...s]`, one
    /// spread of a proven `str` and nothing else (`array` sets it, a `.length` read takes it).
    str_spread: Option<String>,
    /// J94-4 (#316 G6): module `const`s bound to an object literal whose every property is a
    /// plain key naming a module function (`{ write: writeSeam }`, a seam table): each key and
    /// the function it names, so `o.key(...)` is `o["key"](...)`.
    fn_objects: HashMap<String, HashMap<String, String>>,
    /// J87: `const` bindings (never reassigned), which a guard may narrow.
    consts: HashSet<Key>,
    /// J87: narrowed facts in force, innermost last: (binding, what it is here).
    narrow: Vec<(Key, Fact)>,
    /// J87: the identifier being lowered is read where its value cannot escape (`peek`).
    peek_read: bool,
    /// J91-3 (#341): the identifier lowered next is read in a sealed use of this kind (`seal`).
    seal: Option<Seal>,
    /// J91-3 (#341): imported functions of the other compiled modules, with what a call proves.
    imported_rets: HashMap<String, Fact>,
    /// J91-3 (#341): adapter functions whose row promises a `str` (`Contract::Str`).
    str_fns: HashSet<String>,
    /// J94-3P: the `const` bindings of a for-of over a proven `str`, each element one code point
    /// (Python iterates a `str` by code point, as a JS for-of does), so `ch.codePointAt(0)` is
    /// `ord(ch)`.
    code_points: HashSet<Key>,
    /// J94-3P: adapter functions whose row promises a `bool` (`Contract::Bool`).
    bool_fns: HashSet<String>,
    /// J88-2: `import * as fs from 'node:fs'`: local name -> the module specifier.
    namespaces: HashMap<String, String>,
    /// J88-2: lines to emit before the statement being lowered (an arrow function used as a value
    /// becomes a nested `def` there), and that statement's indent.
    pre: Vec<String>,
    cur_indent: usize,
    /// J88-2: how many callback lambdas enclose the expression being lowered.
    in_callback: usize,
    /// J90-P2: the operand of `&&` being lowered cannot change an array's length (`pure_test`),
    /// so `x.length === N` on the left may narrow `x` to an array of exactly N elements there.
    length_ok: bool,
    /// J89-3: `const` bindings of a `new Float64Array(n)` (SUBSET.md, *Typed arrays*).
    typed_arrays: HashSet<Key>,
    /// J89-3: `const` bindings of an array literal: a fresh array no parameter can alias.
    fresh_arrays: HashSet<Key>,
    /// J89-3: the proven copy of a counted loop being lowered (`fast_loop`).
    fast: Option<FastLoop>,
    /// J89-3: `fast_loop` emitted the loop's init already; `c_for_loop` skips it once.
    fast_init_done: bool,
    /// J89-3: an assignment in the proven copy gave a carried `let` a value not proven a number.
    fast_carry_failed: bool,
    /// J90-P3: the proven copies enclosing `fast` (a counted loop nested in another's copy),
    /// innermost last: a binding the outer copy declares keeps its key inside the inner one.
    fast_outer: Vec<FastLoop>,
    /// J90-P3: module `const`s bound to a positive integer literal (a counted loop's stride).
    int_consts: HashMap<String, u64>,

    /// J90-P3: lowering the general loop of a proven copy (the path a failed guard takes): a
    /// counted loop nested in it is lowered once, without a copy of its own.
    in_fallback: usize,

    /// J90-P6: lowering a comprehension's iterable, where an assignment expression is a
    /// SyntaxError: a guarded inline expansion there binds no temporary (`hot`).
    no_walrus: usize,
    /// J90-P6: lowering an inline callback's body (a comprehension element): no expansion.
    hot_comp: usize,
    /// J93-PF (#316 G5): indices into `scopes` of the scopes a generator expression binds (the
    /// parameter of an inline `every` / `some`, `all(... for u in xs)` / `any(...)`).
    genexp_scopes: Vec<usize>,
    /// J93-PF: the lambdas being lowered, innermost last: the length of `scopes` when each opened,
    /// and the generator-expression variables its body reads, which it binds as defaults
    /// (`lambda u=u: ...`, `open_lambda` / `lambda_binds`).
    lambda_caps: Vec<(usize, BTreeSet<String>)>,
    /// J90-P6: the temporaries `hot` has bound, for unique names.
    hot_tmp: usize,
    /// J91-1 (#341): per Python name, what the last read of it proved, stamped with `fact_seq`
    /// when it was read. A guarded expansion takes an operand's fact only from a read made while
    /// lowering that very expression (`proven`): every operand it would test is a name read there.
    name_facts: HashMap<String, (Fact, u64)>,
    fact_seq: u64,
    /// J103-U3: the span start of the `if` statement `split_dict` is lowering the general copy of
    /// (so that statement is not split again).
    dict_split_general: Option<u32>,
    /// J103-U3: the Python names the copy `split_dict` is lowering proves a `dict` (the guarded
    /// binding and its `const` aliases), and how many dict-proven reads of them the copy made.
    dict_split_names: Vec<String>,
    dict_split_hits: usize,
    /// J103-U3: per nested `def` being lowered, the depth of `rets` its body runs at and the meet
    /// of what its `return`s gave so far (None: none yet).
    ret_facts: Vec<(usize, Option<Fact>)>,
    /// J103-U3: the `xs.sort(...)` about to be lowered is the receiver an inline comprehension
    /// iterates at once, so its answer (`xs` itself) is not held: a sealed use of `xs`.
    sealed_sort: bool,
    /// J103-U3: what a `sort` comparator's two parameters are (`element_param` of the receiver),
    /// for the `callback` the comparator is lowered by next.
    sort_elem: Option<Fact>,
}

/// J89-3: what `fast_loop_plan` found in a counted loop's body.
#[derive(Default)]
struct LoopScan {
    var: String,
    assigned: HashSet<String>,
    declared: HashSet<String>,
    typed: HashSet<String>,
    plain: HashSet<String>,
    numeric: BTreeSet<String>,
    pushed: HashSet<String>,
    filled: HashSet<String>,
    /// J90-P: plain arrays whose `.length` the body reads (source names).
    measured: HashSet<String>,
    /// J90-P3: the variables of counted loops nested in the body.
    loop_vars: HashSet<String>,
    /// J90-P3: per plain array read at `i + c`, the largest `c` (0 for `x[i]`).
    offsets: HashMap<String, u64>,
    /// J90-P3: plain arrays some read of which is an operand of arithmetic or a comparison
    /// (directly, or through a `const` the body declares from it): their elements are checked
    /// numbers. The others are only bounds-checked and read as they are.
    numeric_arrays: HashSet<String>,
    /// J90-P3: a `const` the body declares from `x[i + c]`, by name: the array `x`.
    from_read: HashMap<String, String>,
    /// J90-P3: the expression `scan_expr` is about to walk is a SINK, where a value is only
    /// stored or tested and no code can run on it: an array literal's element, `push`'s argument,
    /// an `if` test, a `const` initializer. Anywhere else, reading an element (or a `const` read
    /// from one) makes its array `numeric_arrays`.
    sink: bool,
}

/// J89-3: a counted loop `fast_loop` versions: the bound's Python code, and the guard's parts.
struct LoopPlan {
    var: String,
    bound: String,
    bound_name: Option<String>,
    typed: BTreeSet<String>,
    plain: BTreeSet<String>,
    filled: BTreeSet<String>,
    /// J90-P: plain arrays whose `.length` the body reads, checked lists before the loop.
    measured: BTreeSet<String>,
    /// J90-P3: the stride (`i += S`), 1 for `i += 1` / `i++`.
    step: u64,
    /// J90-P3: per plain array, the largest offset `c` of a read `x[i + c]`.
    offsets: BTreeMap<String, u64>,
    /// J90-P3: plain arrays read only as values (never an operand): bounds-checked, not
    /// `_js_doubles`-checked, and each read proves nothing about its element.
    pass: BTreeSet<String>,
    speculated: Vec<String>,
    carried: Vec<String>,
    declared: HashSet<String>,
}

/// J89-3: what the proven copy of a counted loop `for (let i = a; i < b; i += 1)` may assume: `i`
/// is an int with `0 <= i < b`, `b` is at most the length of every array the body indexes by `i`,
/// each plain array so indexed holds only proven numbers in that range, and nothing in the body
/// can change any of it (`Lowerer::fast_loop_plan`).
#[derive(Clone)]
struct FastLoop {
    /// The loop's span start (the `ver` of the keys the copy declares).
    span: u32,
    /// Names the body declares.
    declared: HashSet<String>,
    /// The loop variable (source name).
    var: String,
    /// Float64Arrays the body indexes by `i` (source names).
    typed: HashSet<String>,
    /// Plain arrays the body reads by `i`, checked by `_js_doubles` (source names).
    plain: HashSet<String>,
    /// J90-P3: plain arrays the body reads by `i` (or `i + c`) as values only, bounds-checked.
    pass: HashSet<String>,
    /// Fresh local arrays (`fresh_arrays`) the body writes at `i`, checked a list long enough.
    filled: HashSet<String>,
    /// Outer `let`s the body assigns and uses as operands, checked a number before the loop and
    /// proven one throughout it when every assignment in the copy assigns a proven number.
    carried: HashSet<String>,
}

/// J87: a module function's signature, as the fixpoint and its call sites need it.
#[derive(Clone)]
struct Sig {
    /// The Python name (the guarded entry when the function is wrapped).
    py: String,
    /// The Python name of the typed body when the function is wrapped.
    typed_py: String,
    exported: bool,
    /// Per parameter: the fact its annotation proves inside the typed body (None: not guarded).
    params: Vec<Option<Fact>>,
}

impl Sig {
    fn typed(&self) -> bool {
        self.params.iter().any(Option::is_some)
    }
}

/// J87: which function body a lowering is emitting.
#[derive(Clone, Copy)]
enum FnSource<'b, 'a> {
    Decl(&'b Function<'a>),
    Arrow(&'b ArrowFunctionExpression<'a>),
}

impl<'s> Lowerer<'s> {
    pub fn new(src: &'s str) -> Self {
        Self::with_ctx(src, ModuleCtx::default())
    }

    pub fn with_ctx(src: &'s str, ctx: ModuleCtx) -> Self {
        Self::with_assume(src, ctx, Assume::default())
    }

    /// J87: one round of the fixpoint, under `assume` (`lib.rs` runs rounds until it is stable).
    pub fn with_assume(src: &'s str, ctx: ModuleCtx, assume: Assume) -> Self {
        Lowerer {
            src,
            refusals: Vec::new(),
            regexes: Vec::new(),
            globals: HashMap::new(),
            error_classes: HashSet::new(),
            adapter_fns: HashSet::new(),
            adapter_decls: HashMap::new(),
            codepoint_fns: HashSet::new(),
            hash_fns: HashSet::new(),
            catch_params: Vec::new(),
            exports: Vec::new(),
            scopes: Vec::new(),
            owners: HashMap::new(),
            tmp: 0,
            ctx,
            classes: HashMap::new(),
            imports: BTreeMap::new(),
            late_imports: BTreeMap::new(),
            cyclic_py: HashSet::new(),
            class_ctx: None,
            ctor: None,
            python_args_ctor: false,
            before_super: false,
            super_base: None,
            defs: Vec::new(),
            breaks: Vec::new(),
            assume,
            observed: Observed::default(),
            scope_owner: Vec::new(),
            typed: false,
            rets: Vec::new(),
            sigs: HashMap::new(),
            module_consts: HashSet::new(),
            fn_objects: HashMap::new(),
            entries_aliases: HashSet::new(),
            module_lets: HashSet::new(),
            global_writes: Vec::new(),
            frozen: HashSet::new(),
            types: TypeDecls::default(),
            declared: HashMap::new(),
            declared_sync: HashMap::new(),
            decl_tys: HashMap::new(),
            imported_from: HashMap::new(),
            statement_call: false,
            spread_list: false,
            in_generator: false,
            yields: 0,
            try_depth: 0,
            imported_methods: HashSet::new(),
            generator_fns: HashSet::new(),
            generator_call_ok: false,
            async_fns: HashSet::new(),
            async_locals: HashSet::new(),
            awaited_call: None,
            cur_class: None,
            in_kept_method: false,
            kept_callees: HashSet::new(),
            kept_imports: HashMap::new(),
            next_mode: AsyncMode::Erased,
            async_fn: None,
            async_concurrent: false,
            cur_fn: None,
            promise_slots: HashSet::new(),
            promise_locals: HashSet::new(),
            unconsumed: Vec::new(),
            kept_locals: HashSet::new(),
            live_lists: Vec::new(),
            live_of: HashMap::new(),
            live_count: 0,
            callback_locals: HashMap::new(),
            registers: false,
            callback_slots: HashSet::new(),
            wrong_slots: HashSet::new(),
            host_async: false,
            host_arrows: HashSet::new(),
            kept_args: HashSet::new(),
            kept_escape: HashSet::new(),
            async_read_ok: HashSet::new(),
            frozen_objects: HashSet::new(),
            plain_objects: HashSet::new(),
            regex_consts: HashMap::new(),
            str_spread: None,
            consts: HashSet::new(),
            narrow: Vec::new(),
            peek_read: false,
            seal: None,
            imported_rets: HashMap::new(),
            str_fns: HashSet::new(),
            code_points: HashSet::new(),
            bool_fns: HashSet::new(),
            namespaces: HashMap::new(),
            pre: Vec::new(),
            cur_indent: 0,
            in_callback: 0,
            length_ok: false,
            typed_arrays: HashSet::new(),
            fresh_arrays: HashSet::new(),
            fast: None,
            fast_init_done: false,
            fast_carry_failed: false,
            fast_outer: Vec::new(),
            int_consts: HashMap::new(),
            in_fallback: 0,
            no_walrus: 0,
            hot_comp: 0,
            genexp_scopes: Vec::new(),
            lambda_caps: Vec::new(),
            hot_tmp: 0,
            name_facts: HashMap::new(),
            fact_seq: 0,
            dict_split_general: None,
            dict_split_names: Vec::new(),
            dict_split_hits: 0,
            ret_facts: Vec::new(),
            sealed_sort: false,
            sort_elem: None,
        }
    }

    /// J87: the assumptions the next round runs under; equal to this round's at the fixpoint.
    pub fn next_assume(&self) -> Assume {
        self.observed.next(&self.assume)
    }

    /// J87: the assumptions this round ran under.
    pub fn assumed(&self) -> &Assume {
        &self.assume
    }

    /// J91-3 (#341): what a call from another module of each exported function proves of its
    /// answer, under the settled assumptions: a call by the exported name runs the guarded entry
    /// (an exported typed function is always wrapped), so what both bodies' returns proved, met;
    /// an untyped function's one body. A function whose returns no round saw proves nothing here
    /// (`Observed::next` keeps such a return optimistic; across modules it is not taken), nor does
    /// any name in `rebound` (hand-written Python rebinds it, so the call may not run this body).
    pub fn export_rets(&self, rebound: &[&str]) -> HashMap<String, Fact> {
        let mut out = HashMap::new();
        for (name, sig) in &self.sigs {
            if !sig.exported
                || rebound.contains(&name.as_str())
                || self.generator_fns.contains(name)
            {
                continue;
            }
            let get = |typed: bool| {
                self.assume.facts.get(&Key::Ret {
                    name: name.clone(),
                    typed,
                })
            };
            let fact = if sig.typed() {
                match (get(true), get(false)) {
                    (Some(a), Some(b)) => a.meet(b),
                    _ => continue,
                }
            } else {
                match get(false) {
                    Some(f) => f.clone(),
                    None => continue,
                }
            };
            if !fact.top && !fact.is_unknown() {
                out.insert(name.clone(), fact);
            }
        }
        out
    }

    fn push_scope(&mut self, locals: HashSet<String>, owner: u32) {
        self.scopes.push(locals);
        self.scope_owner.push(owner);
    }

    fn pop_scope(&mut self) {
        self.scopes.pop();
        self.scope_owner.pop();
    }

    /// J93-PF (#316 G5): a lambda's body is lowered next; `lambda_binds` closes it.
    ///
    /// mypyc 2.4.1 miscompiles a lambda that reads a variable a generator expression binds: inside
    /// `any(_js_and(done(u), lambda: reviewed(u)) for u in units)`, the compiled lambda raises
    /// `UnboundLocalError: local variable "u"` (every builtin that takes a generator, `any`, `all`,
    /// `sum`, `next`, `tuple`, `sorted`, `"".join`, ..., in the J93-PF probe; a list, set or dict
    /// comprehension and a `for` statement compile correctly). Such a lambda takes each of those
    /// variables as a trailing default, `lambda u=u: reviewed(u)`, so its body reads its own
    /// parameter, which mypyc compiles correctly. JS and Python answer the same: the lambda is
    /// called before its element is done (`lib.rs`, the `B023` note), so the value bound when it is
    /// made is the value the closure would read; its call is unchanged (a thunk is called with no
    /// argument, a callback's default follows its `*_`, so no argument a helper passes reaches it).
    fn open_lambda(&mut self) {
        self.lambda_caps.push((self.scopes.len(), BTreeSet::new()));
    }

    /// J93-PF: the defaults the lambda `open_lambda` opened binds: `["u=u"]`, or none.
    fn lambda_binds(&mut self) -> Vec<String> {
        let (_, caps) = self
            .lambda_caps
            .pop()
            .expect("open_lambda before lambda_binds");
        caps.into_iter().map(|py| format!("{py}={py}")).collect()
    }

    /// J87: the key a binding's facts are kept under, if it is a local or a module value `const`.
    fn var_key(&self, name: &str) -> Option<Key> {
        if let Some(i) = self.scopes.iter().rposition(|s| s.contains(name)) {
            // J89-3: a binding the proven copy of a counted loop declares is its own key there.
            // J90-P3: or the enclosing copy that declares it, when copies nest.
            let ver = if i + 1 == self.scopes.len() {
                self.fast
                    .iter()
                    .chain(self.fast_outer.iter().rev())
                    .find(|fast| fast.declared.contains(name))
                    .map_or(0, |fast| fast.span)
            } else {
                0
            };
            return Some(Key::Var {
                typed: self.typed,
                owner: self.scope_owner[i],
                name: name.to_string(),
                ver,
            });
        }
        if self.module_consts.contains(name) {
            return Some(Key::Var {
                typed: false,
                owner: MODULE,
                name: name.to_string(),
                ver: 0,
            });
        }
        None
    }

    /// J87: what this round assumes for `key` (None: nothing yet, so anything), noting the read.
    fn lookup(&mut self, key: &Key) -> Option<Fact> {
        self.observed.read.insert(key.clone());
        self.assume.facts.get(key).cloned()
    }

    /// J87: `name` is bound to `value` (a declaration, an assignment, a loop or parameter binding).
    /// A binding keeps the flags only: its array may be mutated after this point.
    fn bind(&mut self, name: &str, fact: Fact) {
        if let Some(key) = self.var_key(name) {
            self.observed.observe(key, fact.shallow());
        }
    }

    /// J87: a parameter or declared local bound to `fact` (one binding per execution).
    fn bind_decl(&mut self, name: &str, fact: Fact) {
        if let Some(key) = self.var_key(name) {
            self.observed.declared.insert(key);
        }
        self.bind(name, fact);
    }

    /// J87: the Python name of the UTF-16 view of `name`, when that binding's view is hoisted
    /// (`types::Assume::hoist`): computed once beside the binding and indexed inline.
    fn units_of(&mut self, object: &Expression<'_>, proven_str: bool) -> Option<String> {
        if !proven_str {
            return None;
        }
        let Expression::Identifier(id) = strip_parens(object) else {
            return None;
        };
        if !self.is_scoped(id.name.as_str()) {
            return None;
        }
        let key = self.var_key(id.name.as_str())?;
        self.observed.unit_reads.insert(key.clone());
        self.assume
            .hoist
            .contains(&key)
            .then(|| units_name(id.name.as_str()))
    }

    /// J87: `_jsu_<name> = _js_code_units(<name>)` after a binding whose view is hoisted.
    fn hoist_line(&mut self, name: &str, indent: usize, out: &mut Vec<String>) {
        if let Some(key) = self.var_key(name)
            && self.assume.hoist.contains(&key)
        {
            out.push(format!(
                "{}{} = _js_code_units({})",
                pad(indent),
                units_name(name),
                py_name(name, false, false)
            ));
        }
    }

    /// J87: the facts of a local or module `const` applied to its lowered read.
    fn with_binding_facts(&mut self, name: &str, py: Py) -> Py {
        let read = match self.var_key(name) {
            Some(key) => {
                let fact = self.lookup(&key);
                if let Some((_, narrowed)) = self.narrow.iter().rev().find(|(k, _)| *k == key) {
                    let narrowed = narrowed.clone();
                    py.with_fact(Some(&narrowed))
                } else {
                    py.with_fact(fact.as_ref())
                }
            }
            None => py,
        };
        // J91-1: what this read proves, for a guarded expansion of the expression it is in.
        self.fact_seq += 1;
        self.name_facts
            .insert(read.code.clone(), (read.fact(), self.fact_seq));
        read
    }

    /// J91-1 (#341): what is proven of the operand `code` of a guarded expansion: the fact of a
    /// read of that name made after `since` (while lowering the expression the expansion
    /// rewrites), never an optimistic one. Anything else proves nothing.
    fn proven(&self, code: &str, since: u64) -> Fact {
        match self.name_facts.get(code) {
            Some((fact, seq)) if *seq > since && !fact.top && is_name(code) => fact.clone(),
            _ => Fact::default(),
        }
    }

    /// J87: a `const` binding (local or module) named by `e`, which a guard may narrow.
    fn narrowable(&self, e: &Expression<'_>) -> Option<Key> {
        let Expression::Identifier(id) = strip_parens(e) else {
            return None;
        };
        let key = self.var_key(id.name.as_str())?;
        self.narrowable_key(&key).then_some(key)
    }

    /// J87 / J103-U3: `narrowable`'s test of the binding's key.
    fn narrowable_key(&self, key: &Key) -> bool {
        let module = matches!(key, Key::Var { owner: MODULE, .. });
        // J91-3 (#341): and nothing assigns the binding anywhere. A `const` and a `let` of one
        // name in two blocks of a function are one Python binding (one key), so the `const`'s key
        // in `consts` let a guard narrow the `let` past an assignment to it (Node `undefined`,
        // Python a TypeError: tests/j93.rs, `narrowed`). Syntactic (`Assume::assign_spans`).
        let assigned = self
            .assume
            .assign_spans
            .get(key)
            .is_some_and(|spans| !spans.is_empty());
        (module || self.consts.contains(key) || self.assume.stable.contains(key)) && !assigned
    }

    /// J87: the current fact of a binding (a narrowing in force, else this round's assumption).
    fn current(&mut self, key: &Key) -> Option<Fact> {
        match self.narrow.iter().rev().find(|(k, _)| k == key) {
            Some((_, f)) => Some(f.clone()),
            None => self.lookup(key),
        }
    }

    /// J87: what `test` being `when` proves about `const` bindings, each as the fact it narrows
    /// the binding to there (SUBSET.md, Types: narrowing).
    fn narrowings(&mut self, test: &Expression<'_>, when: bool) -> Vec<(Key, Fact)> {
        use BinaryOperator as Op;
        match strip_parens(test) {
            Expression::LogicalExpression(l) => match (l.operator, when) {
                // Both hold (the right one tested where the left one holds).
                (LogicalOperator::And, true) | (LogicalOperator::Or, false) => {
                    // A length the left proves holds past the right only if the right cannot
                    // change it either (J90-P2, `length_ok`).
                    let length_ok = self.length_ok;
                    self.length_ok = length_ok && self.pure_test(&l.right);
                    let mut out = self.narrowings(&l.left, when);
                    self.length_ok = length_ok;
                    let depth = self.narrow.len();
                    self.narrow.extend(out.iter().cloned());
                    let right = self.narrowings(&l.right, when);
                    self.narrow.truncate(depth);
                    out.extend(right);
                    out
                }
                // One of the two holds: what both sides prove of the same binding.
                (LogicalOperator::Or, true) | (LogicalOperator::And, false) => {
                    let left = self.narrowings(&l.left, when);
                    let right = self.narrowings(&l.right, when);
                    left.into_iter()
                        .filter_map(|(key, a)| {
                            right
                                .iter()
                                .find(|(k, _)| *k == key)
                                .map(|(_, b)| (key.clone(), a.meet_core_pub(b)))
                        })
                        .collect()
                }
                _ => Vec::new(),
            },
            Expression::UnaryExpression(u) if u.operator == UnaryOperator::LogicalNot => {
                // `!x` false: x is truthy, so neither null nor undefined.
                if !when && let Some(key) = self.narrowable(&u.argument) {
                    return self
                        .defined_narrowing(key, true, true)
                        .into_iter()
                        .collect();
                }
                self.narrowings(&u.argument, !when)
            }
            // J90-P: `Array.isArray(x)` true: x is a list.
            Expression::CallExpression(c)
                if when
                    && !c.optional
                    && c.arguments.len() == 1
                    && matches!(strip(&c.callee), Expression::StaticMemberExpression(m)
                        if !m.optional && m.property.name == "isArray"
                            && matches!(strip(&m.object), Expression::Identifier(o) if o.name == "Array"))
                    && !self.is_local("Array") =>
            {
                match c.arguments[0]
                    .as_expression()
                    .and_then(|x| self.narrowable(x))
                {
                    Some(key) => vec![(key, Fact::list())],
                    None => Vec::new(),
                }
            }
            // J103-U3: `Number.isFinite(x)` true: `x` is a number Number.isFinite is true of
            // (`types::Fact::finite`), on top of what it already is. Nothing when the binding is
            // still optimistic (the next round narrows it).
            Expression::CallExpression(c)
                if when
                    && !c.optional
                    && c.arguments.len() == 1
                    && matches!(strip(&c.callee), Expression::StaticMemberExpression(m)
                        if !m.optional && m.property.name == "isFinite"
                            && matches!(strip(&m.object), Expression::Identifier(o) if o.name == "Number"))
                    && !self.is_local("Number") =>
            {
                let Some(key) = c.arguments[0]
                    .as_expression()
                    .and_then(|x| self.narrowable(x))
                else {
                    return Vec::new();
                };
                match self.current(&key) {
                    Some(f) if !f.top => vec![(key, Fact { finite: true, ..f })],
                    _ => Vec::new(),
                }
            }
            Expression::Identifier(_) if when => match self.narrowable(test) {
                Some(key) => self
                    .defined_narrowing(key, true, true)
                    .into_iter()
                    .collect(),
                None => Vec::new(),
            },
            Expression::BinaryExpression(b) => {
                let (eq, strict) = match b.operator {
                    Op::StrictEquality => (true, true),
                    Op::StrictInequality => (false, true),
                    Op::Equality => (true, false),
                    Op::Inequality => (false, false),
                    _ => return Vec::new(),
                };
                // The test is true exactly when the two sides are equal (`eq`) or unequal.
                let equal = eq == when;
                // J90-P2: `x.length === N` true, `x` an array: exactly N elements, while nothing
                // can change its length (`length_ok`: the rest of an `&&` that `pure_test` holds).
                if strict && equal && self.length_ok {
                    for (side, other) in [(&b.left, &b.right), (&b.right, &b.left)] {
                        let (Expression::StaticMemberExpression(m), Expression::NumericLiteral(n)) =
                            (strip_parens(side), strip_parens(other))
                        else {
                            continue;
                        };
                        if m.optional
                            || m.property.name != "length"
                            || n.value.fract() != 0.0
                            || !(0.0..=16.0).contains(&n.value)
                        {
                            continue;
                        }
                        let Some(key) = self.narrowable(&m.object) else {
                            continue;
                        };
                        let Some(mut fact) = self.current(&key).filter(|f| f.list && !f.top) else {
                            continue;
                        };
                        fact.tuple = Some(vec![Fact::default(); n.value as usize]);
                        return vec![(key, fact)];
                    }
                }
                // `x === null` / `x == undefined` ...: rules out what it names when unequal.
                for (side, other) in [(&b.left, &b.right), (&b.right, &b.left)] {
                    if !is_nullish_literal(other) {
                        continue;
                    }
                    if matches!(strip_parens(other), Expression::Identifier(_))
                        && self.is_local("undefined")
                    {
                        return Vec::new();
                    }
                    let Some(key) = self.narrowable(side) else {
                        return Vec::new();
                    };
                    if equal {
                        return Vec::new();
                    }
                    let null_lit = matches!(strip_parens(other), Expression::NullLiteral(_));
                    let (no_null, no_undef) = if strict {
                        (null_lit, !null_lit)
                    } else {
                        (true, true)
                    };
                    return self
                        .defined_narrowing(key, no_null, no_undef)
                        .into_iter()
                        .collect();
                }
                if !strict || !equal {
                    return Vec::new();
                }
                // `x === 'lit'` / `typeof x === 'string'` true: what x must then be.
                for (side, other) in [(&b.left, &b.right), (&b.right, &b.left)] {
                    // (Not a number literal: `===` compares numbers as doubles, so an int past
                    // 2^53 can equal one and is not what `num` promises.)
                    let literal = match strip_parens(other) {
                        Expression::StringLiteral(_) => Some(Fact::str_()),
                        _ => None,
                    };
                    if let (Some(fact), Some(key)) = (literal.clone(), self.narrowable(side)) {
                        return vec![(key, fact)];
                    }
                    if let (Expression::UnaryExpression(u), Expression::StringLiteral(s)) =
                        (strip_parens(side), strip_parens(other))
                        && u.operator == UnaryOperator::Typeof
                        && let Some(key) = self.narrowable(&u.argument)
                    {
                        let fact = match s.value.as_str() {
                            Some("string") => Fact::str_(),
                            Some("boolean") => Fact::bool_(),
                            // J103-U2: `_js_typeof` says `bigint` of an instance of `_JsBigInt`
                            // (a subclass too), never of anything else.
                            Some("bigint") => Fact::bigint(),
                            _ => continue,
                        };
                        return vec![(key, fact)];
                    }
                }
                Vec::new()
            }
            _ => Vec::new(),
        }
    }

    /// J87: a binding with the nullish values ruled out (by the test, or because it never holds
    /// the other one) is what its fact says it is when defined.
    fn defined_narrowing(
        &mut self,
        key: Key,
        no_null: bool,
        no_undef: bool,
    ) -> Option<(Key, Fact)> {
        let base = self.current(&key)?;
        let ruled = (no_null || base.never_null()) && (no_undef || base.never_undef());
        let defined = base.defined().filter(|_| ruled)?;
        Some((key, defined))
    }

    /// J87: narrow where `test` is known to be `when`. The binding's own fact already holds only
    /// what it may keep (`bind`, held consts), so a narrowing keeps all of what it proves.
    fn narrow_on(&mut self, test: &Expression<'_>, when: bool) {
        for (key, fact) in self.narrowings(test, when) {
            self.narrow.push((key, fact));
        }
    }

    /// J87: record a binding's annotated data fields (SUBSET.md, *A data field read as data*).
    fn declare_annotation(&mut self, name: &str, annotation: Option<&TSTypeAnnotation<'_>>) {
        let Some(annotation) = annotation else { return };
        // J103-C1: a Promise is never held (`await` is erased, so Python has none to hold); a
        // binding of a function type answering one is called only as the operand of `await`.
        if types::is_promise(&annotation.type_annotation) {
            self.refuse(annotation.span, PROMISE_TYPED_REFUSAL);
            return;
        }
        let promise_fns = &self.ctx.promise_fns;
        if types::returns_promise(&annotation.type_annotation, &|n| promise_fns.contains(n)) {
            self.async_locals.insert(name.to_string());
        }
        self.check_inline_async(&annotation.type_annotation, annotation.span);
        let owner = match self.scopes.iter().rposition(|s| s.contains(name)) {
            Some(i) => self.scope_owner[i],
            None => MODULE,
        };
        if let Some(props) = self.types.annotation_sync_fns(&annotation.type_annotation) {
            self.declared_sync.insert((owner, name.to_string()), props);
        }
        // J103-U5: what the annotation declares, for the read and async checks.
        let decl = self.decl_of_type(&annotation.type_annotation);
        if !decl.is_empty() {
            self.decl_tys.insert((owner, name.to_string()), decl);
        }
        let Some(fields) = self.types.annotation_fields(&annotation.type_annotation) else {
            return;
        };
        self.declared.insert((owner, name.to_string()), fields);
    }

    /// J103-CX: refuse an object type in `t` whose member answering a `Promise` is not among the
    /// call's `async_members` (each module-level declaration's are; one written in a body is not).
    fn check_inline_async(&mut self, t: &TSType<'_>, span: Span) {
        let mut found = BTreeSet::new();
        let promise_fns = &self.ctx.promise_fns;
        types::promise_members(t, &|n| promise_fns.contains(n), &mut found);
        if found.iter().any(|m| !self.ctx.async_members.contains(m)) {
            self.refuse(span, INLINE_ASYNC_REFUSAL);
        }
    }

    /// J103-CX: each argument handed to a parameter of `callee` (a module-level function or class
    /// of the call) annotated Promise-callable (`ModuleCtx::promise_params`) may be read there.
    /// J103-UM3: in a kept body, a name handed to a kept call (`kept`) may hold an `async def`
    /// (`kept_args`); one handed to anything else is refused (`kept_escape`).
    /// J103-UM4: `held` names the parameters of a constructor stored into a held field (a kept
    /// method awaits it): a kept body may hand a binding there as to a kept call.
    fn allow_promise_args(
        &mut self,
        callee: &str,
        args: &[Argument<'_>],
        kept: bool,
        held: Option<&BTreeSet<usize>>,
    ) {
        // J103-UM5: an import bound under another name (`import { render as r }`) is the
        // function its module declares.
        let declared = self
            .imported_from
            .get(callee)
            .map_or(callee, |(_, name)| name.as_str());
        let Some(flags) = self.ctx.promise_params.get(declared).cloned() else {
            return;
        };
        for (at, (arg, ok)) in args.iter().zip(flags).enumerate() {
            if let (true, Some(e)) = (ok, arg.as_expression()) {
                self.allow_async_read(e);
                if self.in_kept() {
                    self.mark_names(e, kept || held.is_some_and(|h| h.contains(&at)));
                }
            }
        }
    }

    /// J103-UM3: the names `e` evaluates to (itself, or either branch of a conditional) go to
    /// `kept_args` (`kept`) or `kept_escape`.
    fn mark_names(&mut self, e: &Expression<'_>, kept: bool) {
        match strip(e) {
            Expression::Identifier(id) => {
                if kept {
                    self.kept_args.insert(id.span);
                } else {
                    self.kept_escape.insert(id.span);
                }
            }
            Expression::ConditionalExpression(c) => {
                self.mark_names(&c.consequent, kept);
                self.mark_names(&c.alternate, kept);
            }
            _ => {}
        }
    }

    /// J103-CX: `e`, a name or a member, may be read here though it is Promise-callable.
    /// J103-UM3: so may either branch of a conditional `e` (each is the value handed on).
    fn allow_async_read(&mut self, e: &Expression<'_>) {
        match strip(e) {
            Expression::Identifier(id) => {
                self.async_read_ok.insert(id.span);
            }
            Expression::StaticMemberExpression(m) => {
                self.async_read_ok.insert(m.span);
            }
            Expression::ConditionalExpression(c) => {
                self.allow_async_read(&c.consequent);
                self.allow_async_read(&c.alternate);
            }
            _ => {}
        }
    }

    /// J87: the receiver's declared type proves `name` is a data field, not a method.
    fn declared_data(&self, object: &Expression<'_>, name: &str) -> bool {
        self.declared_key(object)
            .and_then(|key| self.declared.get(&key))
            .is_some_and(|fields| fields.contains(name))
    }

    /// J103-CX (review F6): the receiver's declared type makes `name` a property holding a sync
    /// function (`types::TypeDecls::sync_fns`), where TypeScript lets no async callable or async
    /// method stand: the async-member rule does not hold it. With `method_too`, it is no method
    /// read as a value either, unless a builtin, compiled class or adapter class has a sync method
    /// so named (one of those could stand there).
    fn declared_sync(&self, object: &Expression<'_>, name: &str, method_too: bool) -> bool {
        let declared = self
            .declared_key(object)
            .and_then(|key| self.declared_sync.get(&key))
            .is_some_and(|props| props.contains(name));
        declared
            && !(method_too
                && (JS_METHOD_NAMES.contains(&name)
                    || METHODS.iter().any(|(m, ..)| *m == name)
                    || self.ctx.sync_methods.contains(name)))
    }

    /// J103-U5 (row 1): `index` / `input` of a binding proven what `exec` answers (`Fact::match_`:
    /// `None` or a `_JsMatchArray`) is data: `_js_get` reads the match array's own attribute, and
    /// `null` throws the TypeError JS throws. No other name of a match array is.
    fn match_data(&mut self, object: &Expression<'_>, name: &str) -> bool {
        if !matches!(name, "index" | "input") {
            return false;
        }
        // A fact is of the value: `m!` and a cast are the same value.
        let Expression::Identifier(id) = strip(object) else {
            return false;
        };
        let Some(key) = self.var_key(id.name.as_str()) else {
            return false;
        };
        self.current(&key).is_some_and(|f| f.match_ && !f.top)
    }

    /// J103-U5: what the annotation `t` declares, in this module.
    fn decl_of_type(&self, t: &TSType<'_>) -> DeclTy {
        let empty = BTreeMap::new();
        let classes = self
            .ctx
            .modules
            .get(&self.ctx.path)
            .map_or(&empty, |m| &m.class_keys);
        types::decl_ty(t, &self.types, classes, &self.ctx.class_infos)
    }

    /// J103-U5: record `decl` as what the binding `name` declares (nothing when it declares
    /// nothing).
    fn declare_decl(&mut self, name: &str, decl: DeclTy) {
        if decl.is_empty() {
            return;
        }
        let owner = match self.scopes.iter().rposition(|s| s.contains(name)) {
            Some(i) => self.scope_owner[i],
            None => MODULE,
        };
        self.decl_tys.insert((owner, name.to_string()), decl);
    }

    /// J103-U5: what TypeScript DECLARES the value of `e` to be, where the compiler can read it:
    /// a binding's annotation (or its initializer's declared type), `new C(...)` of a class, a call
    /// of a module-level function (this module's, or one imported from a compiled module) with a
    /// declared return type, `a ?? b` / `a || b` (what both declare), `e!`. A cast (`as`) declares
    /// nothing: it is no proof.
    fn decl_of(&self, e: &Expression<'_>) -> DeclTy {
        match e {
            Expression::ParenthesizedExpression(p) => self.decl_of(&p.expression),
            Expression::TSNonNullExpression(x) => self.decl_of(&x.expression),
            Expression::Identifier(_) => self
                .declared_key(e)
                .and_then(|key| self.decl_tys.get(&key).cloned())
                .unwrap_or_default(),
            Expression::NewExpression(n) => match strip_parens(&n.callee) {
                Expression::Identifier(c) if !self.is_scoped(c.name.as_str()) => {
                    let key = self
                        .ctx
                        .modules
                        .get(&self.ctx.path)
                        .and_then(|m| m.class_keys.get(c.name.as_str()));
                    match key {
                        Some(key) => DeclTy {
                            fields: Some(
                                self.ctx
                                    .class_infos
                                    .get(key)
                                    .map(|i| i.fields.clone())
                                    .unwrap_or_default(),
                            ),
                            classes: Some(BTreeSet::from([key.clone()])),
                            ..DeclTy::default()
                        },
                        None => DeclTy::default(),
                    }
                }
                _ => DeclTy::default(),
            },
            Expression::CallExpression(c) if !c.optional => match strip_parens(&c.callee) {
                Expression::Identifier(f) if !self.is_scoped(f.name.as_str()) => {
                    let name = f.name.as_str();
                    let found = match self.imported_from.get(name) {
                        Some((module, exported)) => self
                            .ctx
                            .modules
                            .get(module)
                            .filter(|m| m.names.contains_key(exported))
                            .and_then(|m| m.fn_decls.get(exported)),
                        // J103-UX2 (e5): an adapter function's declared return type.
                        None if self.adapter_decls.contains_key(name) => {
                            self.adapter_decls.get(name)
                        }
                        None => self
                            .ctx
                            .modules
                            .get(&self.ctx.path)
                            .and_then(|m| m.fn_decls.get(name)),
                    };
                    found.cloned().unwrap_or_default()
                }
                _ => DeclTy::default(),
            },
            Expression::LogicalExpression(l)
                if matches!(l.operator, LogicalOperator::Coalesce | LogicalOperator::Or) =>
            {
                DeclTy::either(&self.decl_of(&l.left), &self.decl_of(&l.right))
            }
            _ => DeclTy::default(),
        }
    }

    /// J103-U5 (row 3): the receiver's declared type (`decl_of`) makes `name` a data member: a
    /// data property of the interface or object type, or a data field of the class. The read
    /// lowers to `_js_get`, which still refuses at run time a method of the value's actual type.
    fn decl_field(&self, object: &Expression<'_>, name: &str) -> bool {
        if matches!(strip_parens(object), Expression::ThisExpression(_)) {
            return false;
        }
        self.decl_of(object)
            .fields
            .is_some_and(|fields| fields.contains(name))
    }

    /// J103-U5 (row 2): `o["k"]` on a receiver declared a string-keyed record (`Record<string,
    /// T>`, string index signatures only) or proven a plain object (`Fact::dict_`, J103-U3): a
    /// data read, `_js_get(o, "k")`. TypeScript lets no string, array, `Map` or class instance
    /// stand for a string-keyed record, and `_js_get` refuses at run time a method of whatever
    /// does (a builtin prototype's, or a class's through `_js_object_get`). Never a name a plain
    /// object inherits (`Object.prototype`'s) or a function's (`apply`, `bind`, `call`).
    fn record_read(&mut self, object: &Expression<'_>, name: &str) -> bool {
        if OBJECT_PROTO_NAMES.contains(&name) || matches!(name, "apply" | "bind" | "call") {
            return false;
        }
        if matches!(strip_parens(object), Expression::ThisExpression(_)) {
            return false;
        }
        if self.decl_of(object).record {
            return true;
        }
        let Expression::Identifier(id) = strip_parens(object) else {
            return false;
        };
        let Some(key) = self.var_key(id.name.as_str()) else {
            return false;
        };
        self.current(&key).is_some_and(|f| f.dict_ && !f.top)
    }

    /// J103-U5 (row 5): the receiver's declared type is one or more classes (compiled, or a class
    /// adapter row's, read from its module), each NOMINAL (a `private` / `protected` / `#` member,
    /// so TypeScript lets only its instances and its subclasses' stand there), each declaring
    /// `name` as its own sync method, and no class of the call or of those modules that extends
    /// one of them (by name, directly or not) declares `name` async: a call `r.name()` is then a
    /// sync call, outside the async-member set. CX-8 (`declared_sync`) is the property half.
    fn sync_receiver(&self, object: &Expression<'_>, name: &str) -> bool {
        let Some(classes) = self.decl_of(object).classes else {
            return false;
        };
        !classes.is_empty()
            && classes.iter().all(|key| {
                let class = key.rsplit('#').next().unwrap_or_default();
                self.ctx.class_infos.get(key).is_some_and(|info| {
                    info.nominal
                        && info.sync_methods.contains(name)
                        && !self
                            .ctx
                            .async_overrides
                            .contains(&(class.to_string(), name.to_string()))
                        && !self
                            .ctx
                            .async_overrides
                            .contains(&("*".to_string(), name.to_string()))
                })
            })
    }

    /// The (scope owner, name) a receiver that is a binding was declared under.
    fn declared_key(&self, object: &Expression<'_>) -> Option<(u32, String)> {
        let Expression::Identifier(id) = strip_parens(object) else {
            return None;
        };
        let owner = match self
            .scopes
            .iter()
            .rposition(|s| s.contains(id.name.as_str()))
        {
            Some(i) => self.scope_owner[i],
            None if self.globals.contains_key(id.name.as_str()) => MODULE,
            None => return None,
        };
        Some((owner, id.name.to_string()))
    }

    fn refuse(&mut self, span: Span, construct: impl Into<String>) -> Py {
        self.refusals.push(Refusal {
            span,
            construct: construct.into(),
        });
        Py {
            pure: true,
            ..Py::atom("None")
        }
    }

    fn text(&self, span: Span) -> &'s str {
        &self.src[span.start as usize..span.end as usize]
    }

    /// Record that `src` is spelled `py`, refusing a reserved prefix or a fold of two names.
    fn claim(&mut self, src: &str, py: &str, span: Span) {
        if src.starts_with("_js") || src.starts_with("_Js") || src.starts_with("_JS") {
            self.refuse(span, "identifier with the reserved _js prefix");
            return;
        }
        match self.owners.get(py) {
            Some(owner) if owner != src => {
                let construct = format!("name collision ({owner} and {src} both lower to {py})");
                self.refuse(span, construct);
            }
            Some(_) => {}
            None => {
                self.owners.insert(py.to_string(), src.to_string());
            }
        }
    }

    // ---------------------------------------------------------------- module

    /// Lower a whole program to the module body (everything below `__all__`).
    pub fn program(&mut self, program: &Program<'_>) -> String {
        // J87: the module's named types, and every name an `export { ... }` list exports.
        self.types = TypeDecls::read(program);
        let mut listed: HashSet<String> = HashSet::new();
        for stmt in &program.body {
            if let Statement::ExportNamedDeclaration(e) = stmt {
                for specifier in &e.specifiers {
                    listed.insert(specifier.local.name().to_string());
                }
            }
        }
        // Pass 1: module-level names, so a function may call one declared below it.
        for stmt in &program.body {
            if let Statement::ImportDeclaration(i) = stmt {
                self.import(i);
                continue;
            }
            let (decl, exported) = match stmt {
                Statement::ExportDeclaration(e) => (Some(&e.declaration), true),
                _ => (stmt.as_declaration(), false),
            };
            let Some(decl) = decl else { continue };
            match decl {
                Declaration::ClassDeclaration(c) => {
                    if let Some(id) = &c.id {
                        let py = class_py_name(id.name.as_str(), exported);
                        if is_py_keyword(&py) {
                            self.refuse(id.span, "class name that is a Python keyword");
                        }
                        self.claim(id.name.as_str(), &py, id.span);
                        if exported {
                            self.exports.push(py.clone());
                        }
                        self.globals.insert(id.name.to_string(), py.clone());
                        self.classes.insert(id.name.to_string(), py);
                    }
                }
                Declaration::FunctionDeclaration(f) => {
                    if let Some(id) = &f.id {
                        // J103-UM5: an exported kept function is bound to its private kept body;
                        // the public name is a sync wrapper (`public = "boundary"`) or absent.
                        if let (true, Some(&wrapper)) =
                            (f.r#async, self.ctx.kept_public.get(id.name.as_str()))
                        {
                            let name = id.name.as_str();
                            let public = py_name(name, true, false);
                            let kept = kept_py_name(&public);
                            self.claim(name, &kept, id.span);
                            if wrapper {
                                let owner = format!("{name} (its public sync name)");
                                self.claim(&owner, &public, id.span);
                                self.exports.push(public);
                            }
                            self.globals.insert(name.to_string(), kept);
                        } else {
                            self.declare_global(id.name.as_str(), exported, id.span);
                        }
                        let public = exported || listed.contains(id.name.as_str());
                        self.add_sig(id.name.as_str(), public, &f.params, id.span);
                        // J89-4a: a generator has one body, untyped (a guarded entry would have
                        // to `yield from` its typed twin), and its call answers a generator.
                        if f.generator
                            && let Some(sig) = self.sigs.get_mut(id.name.as_str())
                        {
                            sig.params.iter_mut().for_each(|p| *p = None);
                            self.generator_fns.insert(id.name.to_string());
                        }
                        // J103-C1: an async function is a plain `def`; its calls are awaited.
                        if f.r#async {
                            self.async_fns.insert(id.name.to_string());
                        }
                        // J103-UM1: a kept function is an `async def` with one body, untyped (a
                        // guarded entry would have to await its typed twin).
                        if f.r#async && self.ctx.kept_fns.contains(id.name.as_str()) {
                            self.kept_callees.insert(id.name.to_string());
                            if let Some(sig) = self.sigs.get_mut(id.name.as_str()) {
                                sig.params.iter_mut().for_each(|p| *p = None);
                            }
                        }
                    }
                }
                Declaration::VariableDeclaration(v) => {
                    for d in &v.declarations {
                        if let BindingPattern::BindingIdentifier(id) = &d.id {
                            self.declare_global(id.name.as_str(), exported, id.span);
                            let public = exported || listed.contains(id.name.as_str());
                            match &d.init {
                                Some(Expression::ArrowFunctionExpression(a)) => {
                                    self.add_sig(id.name.as_str(), public, &a.params, id.span);
                                    if v.kind == VariableDeclarationKind::Const
                                        && is_entries_alias(a)
                                    {
                                        self.entries_aliases.insert(id.name.to_string());
                                    }
                                }
                                init => {
                                    if v.kind == VariableDeclarationKind::Let {
                                        self.module_lets.insert(id.name.to_string());
                                    }
                                    if v.kind == VariableDeclarationKind::Const {
                                        self.module_consts.insert(id.name.to_string());
                                        if let Some(Expression::NumericLiteral(n)) = init
                                            && n.value >= 1.0
                                            && n.value.fract() == 0.0
                                            && n.value <= 1024.0
                                        {
                                            self.int_consts
                                                .insert(id.name.to_string(), n.value as u64);
                                        }
                                        if !public
                                            && matches!(init, Some(Expression::ArrayExpression(_)))
                                        {
                                            self.frozen.insert(id.name.to_string());
                                        }
                                        if !public
                                            && matches!(init, Some(Expression::ObjectExpression(_)))
                                        {
                                            self.frozen.insert(id.name.to_string());
                                            self.frozen_objects.insert(id.name.to_string());
                                        }
                                        if !public
                                            && let Some(Expression::ObjectExpression(o)) = init
                                            && plain_object(o)
                                        {
                                            self.plain_objects.insert(id.name.to_string());
                                        }
                                        if !public
                                            && let Some(Expression::RegExpLiteral(r)) = init
                                            && (r.regex.flags.is_empty()
                                                || r.regex.flags == RegExpFlags::G)
                                        {
                                            self.regex_consts.insert(
                                                id.name.to_string(),
                                                (
                                                    r.regex.pattern.text.to_string(),
                                                    r.regex.flags == RegExpFlags::G,
                                                ),
                                            );
                                        }
                                        if let Some(Expression::ObjectExpression(o)) = init
                                            && let Some(table) = fn_table(o)
                                        {
                                            self.fn_objects.insert(id.name.to_string(), table);
                                        }
                                        self.declare_annotation(
                                            id.name.as_str(),
                                            d.type_annotation.as_deref(),
                                        );
                                    }
                                }
                            }
                        }
                    }
                }
                _ => {}
            }
        }

        let mut items: Vec<Vec<String>> = Vec::new();
        for stmt in &program.body {
            let mut out = Vec::new();
            self.top_level(stmt, &mut out);
            if !out.is_empty() {
                items.push(out);
            }
        }

        let mut body = String::new();
        if !self.regexes.is_empty() {
            for (i, (pattern, global)) in self.regexes.iter().enumerate() {
                let compiled = format!("_js_re.compile({}, _js_re.ASCII)", py_str(pattern));
                if *global {
                    body.push_str(&format!("_JS_RE_{i} = _JsGlobalRegExp({compiled})\n"));
                } else {
                    body.push_str(&format!("_JS_RE_{i} = {compiled}\n"));
                }
            }
            body.push_str("\n\n");
        }
        let blocks: Vec<String> = items.iter().map(|lines| lines.join("\n") + "\n").collect();
        body.push_str(&blocks.join("\n\n"));
        body
    }

    /// J90-2: refuse a module-level initializer whose Python reads a name imported in a cycle:
    /// it runs while the module is executed, and the cycle may not have bound that name yet.
    fn module_eval_use(&mut self, code: &str, span: Span) {
        let mut hit: Vec<&String> = self
            .cyclic_py
            .iter()
            .filter(|py| uses_ident(code, py))
            .collect();
        hit.sort();
        if let Some(py) = hit.first() {
            let construct = format!("module-level use of {py}, imported in an import cycle");
            self.refuse(span, construct);
        }
    }

    fn declare_global(&mut self, name: &str, exported: bool, span: Span) {
        let py = py_name(name, true, !exported);
        self.claim(name, &py, span);
        if exported {
            self.exports.push(py.clone());
        }
        self.globals.insert(name.to_string(), py);
    }

    fn top_level(&mut self, stmt: &Statement<'_>, out: &mut Vec<String>) {
        match stmt {
            Statement::ExportDeclaration(e) => self.top_declaration(&e.declaration, out),
            Statement::ExportNamedDeclaration(e) => {
                if !e.export_kind.is_type() {
                    self.export_list(e);
                }
            }
            Statement::ExportFromDeclaration(e) => {
                if !e.export_kind.is_type() {
                    self.re_export(e);
                }
            }
            // Resolved in pass 1 (`import`), through a compiled module or the adapter seam.
            Statement::ImportDeclaration(_) => {}
            Statement::EmptyStatement(_) => {}
            _ => match stmt.as_declaration() {
                Some(decl) => self.top_declaration(decl, out),
                None => {
                    self.refuse(stmt.span(), statement_kind(stmt));
                }
            },
        }
    }

    fn top_declaration(&mut self, decl: &Declaration<'_>, out: &mut Vec<String>) {
        match decl {
            Declaration::TSTypeAliasDeclaration(_) | Declaration::TSInterfaceDeclaration(_) => {}
            Declaration::FunctionDeclaration(f) => {
                let Some(id) = &f.id else {
                    self.refuse(f.span, "anonymous function");
                    return;
                };
                match &f.body {
                    Some(_) => self.module_function(id.name.as_str(), FnSource::Decl(f), out),
                    None => {
                        self.refuse(f.span, "function overload signature");
                    }
                }
            }
            Declaration::VariableDeclaration(v) => {
                // J89-2: a module-level `let` is a Python module global. Every function reads it
                // at call time (as JS reads the live binding); a function that assigns it declares
                // it `global` (`local_target`). It holds no facts: anything may be assigned to it.
                if v.kind == VariableDeclarationKind::Let {
                    for d in &v.declarations {
                        let BindingPattern::BindingIdentifier(id) = &d.id else {
                            self.refuse(d.span, "destructuring declaration");
                            continue;
                        };
                        let name = self.globals[id.name.as_str()].clone();
                        let Some(init) = &d.init else {
                            self.refuse(d.span, "module-level let without initializer");
                            continue;
                        };
                        if matches!(init, Expression::ArrowFunctionExpression(_)) {
                            self.refuse(d.span, "module-level let bound to a function");
                            continue;
                        }
                        let value = self.expr(init);
                        self.module_eval_use(&value.code, d.span);
                        out.push(format!("{name} = {}", value.code));
                    }
                    return;
                }
                if v.kind != VariableDeclarationKind::Const {
                    self.refuse(v.span, "module-level let/var");
                    return;
                }
                for d in &v.declarations {
                    let BindingPattern::BindingIdentifier(id) = &d.id else {
                        self.refuse(d.span, "destructuring declaration");
                        continue;
                    };
                    let name = self.globals[id.name.as_str()].clone();
                    match &d.init {
                        Some(Expression::ArrowFunctionExpression(a)) => {
                            self.module_function(id.name.as_str(), FnSource::Arrow(a), out);
                        }
                        Some(init) => {
                            let value = self.expr(init);
                            self.module_eval_use(&value.code, d.span);
                            out.push(format!("{name} = {}", value.code));
                            // J87: a frozen array keeps what its elements are; any other const
                            // keeps the flags of its value (the binding never changes).
                            let source = id.name.as_str();
                            let frozen = self.frozen.contains(source)
                                && !self.assume.escaped.contains(source);
                            let fact = value.fact();
                            let fact = if frozen {
                                // J91-3: a module constant is never `own` (every call shares it).
                                Fact {
                                    tuple: None,
                                    own: false,
                                    ..fact
                                }
                            } else {
                                fact.shallow()
                            };
                            self.observed.observe(
                                Key::Var {
                                    typed: false,
                                    owner: MODULE,
                                    name: source.to_string(),
                                    ver: 0,
                                },
                                fact,
                            );
                        }
                        None => {
                            self.refuse(d.span, "const without initializer");
                        }
                    }
                }
            }
            Declaration::ClassDeclaration(c) => self.class_decl(c, out),
            Declaration::TSEnumDeclaration(e) => {
                self.refuse(e.span, "enum");
            }
            other => {
                self.refuse(other.span(), "declaration");
            }
        }
    }

    // ---------------------------------------------------------------- functions

    /// J87: record a module function's signature; one whose parameters carry a provable annotation
    /// gets a typed body (and, when wrapped, a guarded entry under its own name).
    fn add_sig(&mut self, name: &str, exported: bool, params: &FormalParameters<'_>, span: Span) {
        let py = self.globals[name].clone();
        let facts: Vec<Option<Fact>> = params
            .items
            .iter()
            .map(|p| {
                if p.optional
                    || p.initializer.is_some()
                    || !matches!(p.pattern, BindingPattern::BindingIdentifier(_))
                {
                    return None;
                }
                p.type_annotation
                    .as_ref()
                    .and_then(|a| self.types.param_fact(&a.type_annotation))
            })
            .collect();
        let sig = Sig {
            typed_py: format!("_{}__typed", py.trim_start_matches('_')),
            py,
            exported,
            params: facts,
        };
        if sig.typed() {
            if exported {
                self.observed.wrapped.insert(name.to_string());
            }
            if exported || self.assume.wrapped.contains(name) {
                let owner = format!("{name} (its typed body)");
                self.claim(&owner, &sig.typed_py.clone(), span);
            }
        }
        self.sigs.insert(name.to_string(), sig);
    }

    fn is_wrapped(&self, name: &str) -> bool {
        self.sigs
            .get(name)
            .is_some_and(|sig| sig.typed() && (sig.exported || self.assume.wrapped.contains(name)))
    }

    /// A module function: one body, or (J87) a typed body whose parameters hold what their
    /// annotations say, plus, when anything may call it with an unproven argument, a guarded entry
    /// under the function's own name that checks the arguments and runs the typed body or the
    /// untyped one (SUBSET.md, Types).
    fn module_function(&mut self, src: &str, source: FnSource<'_, '_>, out: &mut Vec<String>) {
        // J103-UM2: the function whose observations and hints its body gives.
        let async_fn = matches!(source, FnSource::Decl(f) if f.r#async);
        let saved_fn = self.cur_fn.replace((src.to_string(), async_fn));
        self.promise_locals.clear();
        self.unconsumed.clear();
        self.kept_locals.clear();
        self.host_arrows.clear();
        self.module_function_inner(src, source, out);
        self.cur_fn = saved_fn;
    }

    fn module_function_inner(
        &mut self,
        src: &str,
        source: FnSource<'_, '_>,
        out: &mut Vec<String>,
    ) {
        let sig = self.sigs[src].clone();
        // J103-UM1: the mode its row gives it (`ModuleCtx::kept_fns`, `boundary_fns`).
        let async_fn = matches!(source, FnSource::Decl(f) if f.r#async);
        let mode = if async_fn && self.ctx.kept_fns.contains(src) {
            AsyncMode::Kept
        } else if async_fn && self.ctx.boundary_fns.contains(src) {
            AsyncMode::Boundary
        } else {
            AsyncMode::Erased
        };
        self.next_mode = mode;
        let ret = |typed: bool| Key::Ret {
            name: src.to_string(),
            typed,
        };
        if !sig.typed() {
            self.typed = false;
            let def_at = out.len();
            self.function_body(&sig.py, source, &[], None, ret(false), out);
            // J103-UM5: an exported kept function runs work at once (another module's kept body
            // or a host may await it beside other work, as a kept method), and its public name,
            // when its row keeps one, is a sync `def` crossing into the kept body.
            if mode == AsyncMode::Kept
                && let Some(&wrapper) = self.ctx.kept_public.get(src)
            {
                self.observed.concurrent.insert(src.to_string());
                if wrapper {
                    let public = py_name(src, true, false);
                    out.extend(sync_wrapper(&out[def_at], &sig.py, &public, ""));
                }
            }
            return;
        }
        let wrapped = self.is_wrapped(src);
        let typed_name = if wrapped {
            sig.typed_py.clone()
        } else {
            sig.py.clone()
        };
        self.typed = true;
        let typed_at = out.len();
        self.function_body(&typed_name, source, &sig.params, None, ret(true), out);
        if wrapped {
            self.typed = false;
            let guard = (sig.typed_py.as_str(), sig.params.as_slice());
            let mut untyped = Vec::new();
            self.next_mode = mode;
            self.function_body(&sig.py, source, &[], Some(guard), ret(false), &mut untyped);
            // J90-P2: when the guarded entry's own body is the typed body line for line (the
            // annotations proved nothing the lowering used), one body serves both names: the
            // entry without its guard, and the typed name bound to it.
            let guard_at = untyped
                .iter()
                .position(|l| l.starts_with("    if ") && l.ends_with(':'))
                .filter(|&k| {
                    untyped.get(k + 1).is_some_and(|l| {
                        l.starts_with(&format!("        return {}(", sig.typed_py))
                    })
                });
            // J90-P3: line for line up to the compiler's own temporaries (`_js_caught3` in one
            // body, `_js_caught9` in the other): each is local to its body, so renaming them
            // consistently changes nothing the body does.
            let same = guard_at.is_some_and(|k| {
                let typed = &out[typed_at..];
                let head = |l: &str, name: &str| {
                    l.strip_prefix(&format!("def {name}(")).map(str::to_string)
                };
                let a: Vec<&String> = typed[1..k].iter().chain(&typed[k..]).collect();
                let b: Vec<&String> = untyped[1..k].iter().chain(&untyped[k + 2..]).collect();
                typed.len() + 2 == untyped.len()
                    && head(&typed[0], &sig.typed_py).is_some()
                    && head(&typed[0], &sig.typed_py) == head(&untyped[0], &sig.py)
                    && canonical_temps(&a) == canonical_temps(&b)
            });
            if let Some(k) = guard_at.filter(|_| same) {
                out.truncate(typed_at);
                untyped.drain(k..k + 2);
                out.extend(untyped);
                out.push(String::new());
                out.push(String::new());
                out.push(format!("{} = {}", sig.typed_py, sig.py));
            } else {
                out.push(String::new());
                out.push(String::new());
                out.extend(untyped);
            }
        }
        self.typed = false;
    }

    fn function_body(
        &mut self,
        name: &str,
        source: FnSource<'_, '_>,
        facts: &[Option<Fact>],
        guard: Option<(&str, &[Option<Fact>])>,
        ret: Key,
        out: &mut Vec<String>,
    ) {
        let (params, owner, statements) = match source {
            FnSource::Decl(f) => {
                // J89-4a: a module `function*` lowers to a Python generator function.
                // J103-C1: an `async function` lowers to a plain `def` (its `await`s erased).
                if f.r#async && f.generator {
                    self.refuse(f.span, "async generator function");
                }
                let body = f.body.as_ref().map(|b| b.statements.as_slice());
                (&f.params, f.span.start, body)
            }
            FnSource::Arrow(a) => {
                if a.r#async {
                    self.refuse(a.span, ASYNC_ARROW_REFUSAL);
                }
                let body = match &a.body {
                    ArrowFunctionBody::FunctionBody(b) => Some(b.statements.as_slice()),
                    _ => None,
                };
                (&a.params, a.span.start, body)
            }
        };
        let names = self.params(params);
        let mut locals: HashSet<String> = names.iter().map(|(src, _)| src.clone()).collect();
        if let Some(statements) = statements {
            let mut stack = vec![locals.clone()];
            self.collect_block(statements, &mut stack, &mut locals);
        }
        let generator = matches!(source, FnSource::Decl(f) if f.generator);
        let saved_generator = std::mem::replace(&mut self.in_generator, generator);
        let saved_yields = std::mem::replace(&mut self.yields, 0);
        let saved_try = std::mem::replace(&mut self.try_depth, 0);
        if generator {
            // Its call answers a generator object, of which nothing is proven.
            self.observed.observe(ret.clone(), Fact::default());
        }
        self.push_scope(locals, owner);
        self.rets.push(Some(ret.clone()));
        self.bind_params(params, facts);
        // J103-UM1: a kept function is an `async def`; a boundary stays a `def`.
        let mode = std::mem::take(&mut self.next_mode);
        let saved_async_fn = self.async_fn;
        let saved_concurrent = self.async_concurrent;
        if mode != AsyncMode::Erased {
            self.async_fn = Some((mode, self.rets.len(), self.lambda_caps.len(), 0));
        }
        // J103-UM2: a kept function the fixpoint found running work at once (`Assume::concurrent`).
        self.async_concurrent = mode == AsyncMode::Kept
            && self
                .cur_fn
                .as_ref()
                .is_some_and(|(f, _)| self.assume.concurrent.contains(f));
        let def = if mode == AsyncMode::Kept {
            "async def"
        } else {
            "def"
        };
        out.push(format!("{def} {name}({}):", join_params(&names)));
        let def_at = out.len();
        self.global_writes.push(BTreeSet::new());
        if let Some((typed, admitted)) = guard {
            let bare: Vec<&str> = names
                .iter()
                .map(|(_, py)| py.split('=').next().unwrap_or(py))
                .collect();
            let tests: Vec<String> = admitted
                .iter()
                .zip(&bare)
                .filter_map(|(fact, name)| fact.as_ref().map(|f| types::guard_test(f, name)))
                .collect();
            out.push(format!("    if {}:", tests.join(" and ")));
            out.push(format!("        return {typed}({})", bare.join(", ")));
        }
        self.param_defaults(params, 1, out);
        self.hoist_params(params, 1, out);
        match (source, statements) {
            (_, Some(statements)) => {
                self.block(statements, 1, out);
                if generator {
                    // J89-4a: a body with no `yield` is still a generator, as `function*` is.
                    if self.yields == 0 {
                        if !ends_in_exit(statements) {
                            out.push("    return".to_string());
                        }
                        out.push("    yield  # a function* is a generator".to_string());
                    }
                } else if !ends_in_exit(statements) {
                    // J86: a body that can run off its end returns `undefined`, as JS does
                    // (Python: `None`).
                    out.push("    return _JS_UNDEFINED".to_string());
                }
                if types::completes(statements) {
                    self.observed.observe(ret, Fact::default());
                }
            }
            (FnSource::Arrow(a), None) => {
                let expr = a
                    .body
                    .as_expression()
                    .expect("an arrow body is a block or an expression");
                let value = self.expr(expr);
                out.push(format!("    return {}", value.code));
                self.observed.observe(ret, value.fact());
            }
            (FnSource::Decl(_), None) => {}
        }
        let writes = self.global_writes.pop().unwrap_or_default();
        if !writes.is_empty() {
            let names: Vec<String> = writes.iter().map(|n| self.globals[n].clone()).collect();
            out.insert(def_at, format!("    global {}", names.join(", ")));
        }
        // J103-UM1: a row is held to what the body does: a kept function awaits a kept function
        // (UM2: or runs work at once), a boundary crosses into one.
        if mode != AsyncMode::Erased
            && let (Some((_, _, _, 0)), FnSource::Decl(f)) = (self.async_fn, source)
        {
            match mode {
                AsyncMode::Kept => {
                    self.refuse(
                        f.span,
                        "async_kept row for a function that needs no event loop",
                    );
                }
                AsyncMode::Boundary => {
                    self.refuse(
                        f.span,
                        "async_boundary row for a function that awaits no kept function",
                    );
                }
                AsyncMode::Erased => {}
            }
        }
        // J103-UM2: a promise held in a const and never observed.
        if mode == AsyncMode::Kept {
            self.unobserved_at_end();
        }
        self.async_fn = saved_async_fn;
        self.async_concurrent = saved_concurrent;
        self.rets.pop();
        self.pop_scope();
        self.in_generator = saved_generator;
        self.yields = saved_yields;
        self.try_depth = saved_try;
    }

    /// J87: bind each parameter to what the body may assume of it: its annotation's fact in the
    /// typed body, nothing anywhere else.
    fn bind_params(&mut self, params: &FormalParameters<'_>, facts: &[Option<Fact>]) {
        for (i, p) in params.items.iter().enumerate() {
            if let BindingPattern::BindingIdentifier(id) = &p.pattern {
                let fact = facts.get(i).cloned().flatten().unwrap_or_default();
                self.bind_decl(id.name.as_str(), fact);
                self.declare_annotation(id.name.as_str(), p.type_annotation.as_deref());
            }
        }
    }

    /// J87: the hoisted UTF-16 views of the parameters, at the top of a body.
    fn hoist_params(
        &mut self,
        params: &FormalParameters<'_>,
        indent: usize,
        out: &mut Vec<String>,
    ) {
        for p in &params.items {
            if let BindingPattern::BindingIdentifier(id) = &p.pattern {
                self.hoist_line(id.name.as_str(), indent, out);
            }
        }
    }

    /// J87: a `return` of `fact` from the innermost body that records its returns.
    fn observe_return(&mut self, fact: Fact) {
        // J103-U3: a `return` of the nested `def` itself (not of a function nested in it).
        let depth = self.rets.len();
        if let Some((at, slot)) = self.ret_facts.last_mut()
            && *at == depth
        {
            *slot = Some(match slot.take() {
                Some(seen) => seen.meet(&fact),
                None => fact.clone(),
            });
        }
        if let Some(Some(key)) = self.rets.last().cloned() {
            self.observed.observe(key, fact);
        }
    }

    /// `if p is _JS_UNDEFINED: p = <default>` for each defaulted parameter, in order: JS applies a
    /// default when the argument is missing or `undefined`, evaluated at call time (J86).
    fn param_defaults(
        &mut self,
        params: &FormalParameters<'_>,
        indent: usize,
        out: &mut Vec<String>,
    ) {
        for p in &params.items {
            let (Some(init), BindingPattern::BindingIdentifier(id)) = (&p.initializer, &p.pattern)
            else {
                continue;
            };
            let name = py_name(id.name.as_str(), false, false);
            let value = self.expr(init);
            out.push(format!("{}if {name} is _JS_UNDEFINED:", pad(indent)));
            out.push(format!("{}{name} = {}", pad(indent + 1), value.code));
        }
    }

    /// Parameter list: `(source name, python spelling)`. An optional parameter defaults to
    /// `undefined`, which is what JS passes for a missing argument.
    fn params(&mut self, params: &FormalParameters<'_>) -> Vec<(String, String)> {
        let mut names = Vec::new();
        for p in &params.items {
            let BindingPattern::BindingIdentifier(id) = &p.pattern else {
                self.refuse(p.span, "destructuring parameter");
                continue;
            };
            let py = py_name(id.name.as_str(), false, false);
            self.claim(id.name.as_str(), &py, id.span);
            let spelled = if p.optional || p.initializer.is_some() {
                format!("{py}=_JS_UNDEFINED")
            } else {
                py
            };
            names.push((id.name.to_string(), spelled));
        }
        if let Some(rest) = &params.rest {
            self.refuse(rest.span, "rest parameter");
        }
        names
    }

    // ---------------------------------------------------------------- binding analysis

    fn collect_block(
        &mut self,
        stmts: &[Statement<'_>],
        stack: &mut Vec<HashSet<String>>,
        all: &mut HashSet<String>,
    ) {
        stack.push(HashSet::new());
        for s in stmts {
            self.collect_stmt(s, stack, all);
        }
        stack.pop();
    }

    fn collect_nested(
        &mut self,
        s: &Statement<'_>,
        stack: &mut Vec<HashSet<String>>,
        all: &mut HashSet<String>,
    ) {
        match s {
            Statement::BlockStatement(b) => self.collect_block(&b.body, stack, all),
            other => self.collect_block(std::slice::from_ref(other), stack, all),
        }
    }

    fn collect_stmt(
        &mut self,
        s: &Statement<'_>,
        stack: &mut Vec<HashSet<String>>,
        all: &mut HashSet<String>,
    ) {
        match s {
            Statement::VariableDeclaration(v) => {
                for d in &v.declarations {
                    self.declare_pattern(&d.id, stack, all);
                }
            }
            Statement::BlockStatement(b) => self.collect_block(&b.body, stack, all),
            Statement::IfStatement(i) => {
                self.collect_nested(&i.consequent, stack, all);
                if let Some(alt) = &i.alternate {
                    self.collect_nested(alt, stack, all);
                }
            }
            Statement::WhileStatement(w) => self.collect_nested(&w.body, stack, all),
            Statement::ForStatement(f) => {
                stack.push(HashSet::new());
                if let Some(ForStatementInit::VariableDeclaration(v)) = &f.init {
                    for d in &v.declarations {
                        self.declare_pattern(&d.id, stack, all);
                    }
                }
                self.collect_nested(&f.body, stack, all);
                stack.pop();
            }
            Statement::TryStatement(t) => {
                self.collect_block(&t.block.body, stack, all);
                if let Some(handler) = &t.handler {
                    self.collect_block(&handler.body.body, stack, all);
                }
                if let Some(finalizer) = &t.finalizer {
                    self.collect_block(&finalizer.body, stack, all);
                }
            }
            // A switch body is one block scope, whatever case a declaration sits under.
            Statement::SwitchStatement(sw) => {
                stack.push(HashSet::new());
                for case in &sw.cases {
                    for s in &case.consequent {
                        self.collect_stmt(s, stack, all);
                    }
                }
                stack.pop();
            }
            Statement::LabeledStatement(l) => self.collect_nested(&l.body, stack, all),
            Statement::ForOfStatement(f) => {
                stack.push(HashSet::new());
                if let ForStatementLeft::VariableDeclaration(v) = &f.left {
                    for d in &v.declarations {
                        self.declare_pattern(&d.id, stack, all);
                    }
                }
                self.collect_nested(&f.body, stack, all);
                stack.pop();
            }
            _ => {}
        }
    }

    fn declare_pattern(
        &mut self,
        pattern: &BindingPattern<'_>,
        stack: &mut [HashSet<String>],
        all: &mut HashSet<String>,
    ) {
        match pattern {
            BindingPattern::BindingIdentifier(id) => {
                let name = id.name.to_string();
                if stack.iter().any(|block| block.contains(&name)) {
                    self.refuse(id.span, "shadowed binding");
                    return;
                }
                if self.globals.contains_key(&name) {
                    self.refuse(id.span, "local binding that shadows a module-level name");
                    return;
                }
                let py = py_name(&name, false, false);
                self.claim(&name, &py, id.span);
                stack
                    .last_mut()
                    .expect("a block is open")
                    .insert(name.clone());
                all.insert(name);
            }
            BindingPattern::ArrayPattern(a) => {
                for element in a.elements.iter().flatten() {
                    self.declare_pattern(element, stack, all);
                }
            }
            BindingPattern::ObjectPattern(o) => {
                for property in &o.properties {
                    self.declare_pattern(&property.value, stack, all);
                }
            }
            // Refused where the declaration is lowered.
            _ => {}
        }
    }

    fn resolve(&mut self, name: &str, span: Span) -> Py {
        let peeked = std::mem::take(&mut self.peek_read);
        let seal = self.seal.take();
        // J87-3: what a `catch` binding holds may be a Python exception (an adapter's OSError),
        // whose properties JS would read differently; only rethrowing it is accepted.
        // J88-2: read as a value, it is what was caught; the runtime answers only what JS would
        // read of it (`_js_get`: an fs error's `code`, a JS Error's own properties) and refuses
        // the rest.
        if let Some((_, caught)) = self.catch_params.iter().rev().find(|(n, _)| n == name) {
            return Py::atom(caught.clone());
        }
        if let Some(at) = self.scopes.iter().rposition(|scope| scope.contains(name)) {
            // J93-PF: a generator expression's variable read inside a lambda made in it.
            if self.genexp_scopes.contains(&at) {
                let py = py_name(name, false, false);
                for (opened, caps) in &mut self.lambda_caps {
                    if *opened > at {
                        caps.insert(py.clone());
                    }
                }
            }
            self.seal_read(name, seal);
            // J89-3: a Float64Array is only indexed, written by index and measured; any other
            // read would hand its list of floats to code that takes it for a plain array.
            if self
                .var_key(name)
                .is_some_and(|key| self.typed_arrays.contains(&key))
            {
                return self.refuse(
                    span,
                    "a Float64Array used as a value (only t[i], t[i] = v and t.length are accepted)",
                );
            }
            // J87: a `const` read anywhere its value can escape keeps no array contents.
            if !peeked
                && let Some(key) = self.var_key(name)
                && self.consts.contains(&key)
            {
                self.observed.escaped_locals.insert(key);
            }
            let read = Py {
                pure: true,
                ..Py::atom(py_name(name, false, false))
            };
            return self.with_binding_facts(name, read);
        }
        if self.globals.contains_key(name) {
            return self.global_read(name, span, true);
        }
        if name == "undefined" {
            return Py {
                pure: true,
                is_undef: true,
                ..Py::atom("_JS_UNDEFINED")
            };
        }
        // J86: the two non-finite number globals.
        if name == "Infinity" || name == "NaN" {
            return Py {
                pure: true,
                is_num: true,
                is_double: true,
                ..Py::atom(if name == "NaN" {
                    "_JS_NAN"
                } else {
                    "_JS_INFINITY"
                })
            };
        }
        let construct = format!("global {name}");
        self.refuse(span, construct)
    }

    /// A module-level name read as a value. J87: a module function read anywhere but as a direct
    /// callee needs its guarded entry; a frozen array read anywhere but a destructuring `for-of`
    /// escapes; a module value `const` carries what its initializer proved.
    fn global_read(&mut self, name: &str, _span: Span, escapes: bool) -> Py {
        let py = self.globals[name].clone();
        if self.sigs.get(name).is_some_and(Sig::typed) {
            self.observed.wrapped.insert(name.to_string());
        }
        if escapes && self.frozen.contains(name) {
            self.observed.escaped.insert(name.to_string());
        }
        let read = Py {
            pure: true,
            ..Py::atom(py)
        };
        self.with_binding_facts(name, read)
    }

    /// J87: lower `e`, a read whose value cannot escape when `e` is a local: the object of a
    /// literal index, the operand of a nullish or truthiness test.
    fn peek(&mut self, e: &Expression<'_>) -> Py {
        if let Expression::Identifier(id) = strip_parens(e)
            && self.is_scoped(id.name.as_str())
        {
            self.peek_read = true;
        }
        let value = self.expr(e);
        self.peek_read = false;
        value
    }

    /// J91-3 (#341): the next identifier lowered, `e` itself when it names a local, is read in a
    /// sealed use of this kind. Anything but a local name is not marked (its reads are its own).
    fn seal_next(&mut self, e: &Expression<'_>, kind: Seal) {
        if let Expression::Identifier(id) = strip(e)
            && self.is_scoped(id.name.as_str())
        {
            self.seal = Some(kind);
        }
    }

    /// J91-3 (#341): note a read of the local `name` (`seal`: the sealed use it is, if any): the
    /// nested functions it is read from (`Assume::captured`), and, unless the read is a sealed use,
    /// that its value escapes (`Assume::unsealed`).
    fn seal_read(&mut self, name: &str, seal: Option<Seal>) {
        let Some(i) = self.scopes.iter().rposition(|s| s.contains(name)) else {
            return;
        };
        let Some(key) = self.var_key(name) else {
            return;
        };
        let declared_in = self.scope_owner[i];
        let here = self.scope_owner.last().copied();
        if here != Some(declared_in) {
            let nested: BTreeSet<u32> = self.scope_owner[i + 1..]
                .iter()
                .copied()
                .filter(|o| *o != declared_in)
                .collect();
            self.observed
                .captured
                .entry(key.clone())
                .or_default()
                .extend(nested);
        }
        let sealed = match seal {
            Some(Seal::Use) => true,
            Some(Seal::Return) => here == Some(declared_in) && self.returnable(&key),
            Some(Seal::Call) => here == Some(declared_in),
            None => false,
        };
        if !sealed {
            self.observed.unsealed.insert(key);
        }
    }

    /// J91-3 (#341): every nested function that reads `key` is a sealed closure (`const f = (...)
    /// => ...` whose every read is a direct call from the body that declares it), so none can run
    /// once that body has returned: a `return` of the value hands the caller the only reference.
    fn returnable(&self, key: &Key) -> bool {
        self.assume.captured.get(key).is_none_or(|owners| {
            owners.iter().all(|owner| {
                self.assume
                    .closures
                    .get(owner)
                    .is_some_and(|f| !self.assume.unsealed.contains(f))
            })
        })
    }

    /// J91-3 (#341): `x.push(...)`, `x.set(k, v)` or `x.add(v)` on the local `const` `x`: what it
    /// now holds, met into its binding's fact (a meet only weakens it, so a call on anything
    /// else costs nothing but facts).
    fn fill(&mut self, object: &Expression<'_>, fact: Fact) {
        if let Expression::Identifier(id) = strip(object)
            && self.is_scoped(id.name.as_str())
            && let Some(key) = self.var_key(id.name.as_str())
            && self.consts.contains(&key)
        {
            self.observed.observe(key, fact);
        }
    }

    /// J94-4P: `e` names the `const` of a for-of over a proven `str` (`code_points`): one code
    /// point, a Python `str` of length 1. Type-only wrappers (`ch as K`, `ch!`) are looked through:
    /// they write no code.
    fn is_code_point(&self, e: &Expression<'_>) -> bool {
        matches!(strip(e), Expression::Identifier(id)
            if self.var_key(id.name.as_str()).is_some_and(|k| self.code_points.contains(&k)))
    }

    /// J87: the object of a member read. A frozen module object read here does not escape.
    fn member_object(&mut self, object: &Expression<'_>) -> Py {
        if let Expression::Identifier(id) = strip_parens(object)
            && self.frozen.contains(id.name.as_str())
            && !self.is_scoped(id.name.as_str())
            && self.frozen_objects.contains(id.name.as_str())
        {
            return self.global_read(id.name.as_str(), id.span, false);
        }
        self.expr(object)
    }

    /// J87: a property of a frozen module object is one of its literal values, or `undefined`.
    fn frozen_member(&self, object: &Py, read: Py) -> Py {
        match &object.elem {
            // J91-3 (#341): an `own` list, Map or Set's `elem` is what it holds, not property values.
            Some(value) if !object.is_list && !object.top && !object.own => Py {
                nn: Some(Box::new(value.shallow())),
                no_null: value.never_null(),
                ..read
            },
            _ => read,
        }
    }

    /// J89-3: the source name of the Float64Array binding `e` names, if it names one.
    fn typed_array(&self, e: &Expression<'_>) -> Option<String> {
        let Expression::Identifier(id) = strip(e) else {
            return None;
        };
        let name = id.name.as_str();
        if !self.is_scoped(name) {
            return None;
        }
        let key = self.var_key(name)?;
        self.typed_arrays.contains(&key).then(|| name.to_string())
    }

    /// J89-3: in the proven copy of a counted loop, `e` is its loop variable.
    fn is_fast_index(&self, e: &Expression<'_>) -> bool {
        matches!((strip(e), &self.fast), (Expression::Identifier(id), Some(fast)) if id.name == fast.var.as_str())
    }

    /// J90-P3: `e` may be evaluated twice: a local name, or a literal index into one (a read
    /// of a list or a dict element runs no code).
    fn twice_safe(&self, e: &Expression<'_>) -> bool {
        match strip(e) {
            Expression::Identifier(id) => self.is_scoped(id.name.as_str()),
            Expression::ComputedMemberExpression(m) => {
                matches!(strip(&m.object), Expression::Identifier(id) if self.is_scoped(id.name.as_str()))
                    && matches!(strip(&m.expression), Expression::NumericLiteral(_))
            }
            _ => false,
        }
    }

    /// J90-P3: `c` when `e` is `var + c` (or `var` itself, 0), `c` a whole-number literal or a
    /// module `const` bound to one.
    fn index_offset(&self, e: &Expression<'_>, var: &str) -> Option<u64> {
        match strip(e) {
            Expression::Identifier(id) if id.name == var => Some(0),
            Expression::BinaryExpression(b) if b.operator == BinaryOperator::Addition => {
                if !matches!(strip(&b.left), Expression::Identifier(x) if x.name == var) {
                    return None;
                }
                self.int_literal(&b.right)
            }
            _ => None,
        }
    }

    /// J90-P3: a whole-number literal from 0 to 1024, or a module `const` bound to one.
    fn int_literal(&self, e: &Expression<'_>) -> Option<u64> {
        match strip(e) {
            Expression::NumericLiteral(n)
                if n.value >= 0.0 && n.value.fract() == 0.0 && n.value <= 1024.0 =>
            {
                Some(n.value as u64)
            }
            Expression::Identifier(id) if !self.is_scoped(id.name.as_str()) => {
                self.int_consts.get(id.name.as_str()).copied()
            }
            _ => None,
        }
    }

    /// J90-P3: in the proven copy of a counted loop, the offset `c` of an index `i + c` (0 for
    /// `i` itself) into an array the copy reads directly.
    fn fast_offset(&self, e: &Expression<'_>) -> Option<u64> {
        let fast = self.fast.as_ref()?;
        self.index_offset(e, &fast.var)
    }

    fn is_scoped(&self, name: &str) -> bool {
        self.scopes.iter().any(|scope| scope.contains(name))
    }

    fn is_local(&self, name: &str) -> bool {
        self.scopes.iter().any(|scope| scope.contains(name)) || self.globals.contains_key(name)
    }

    // ---------------------------------------------------------------- statements

    fn block(&mut self, stmts: &[Statement<'_>], indent: usize, out: &mut Vec<String>) {
        // J103-UX (F3, UM2 residual 3): a block of a kept body that holds a promise in a `const`
        // keeps the promises not yet observed in a list (`_js_liveN`; an observation takes its
        // promise out, `_js_seen`), and a throw that leaves the block runs `_js_unobserved`, which
        // refuses when one is pending or rejected: Node would report its rejection as unhandled
        // and exit, Python would never see it.
        if self.in_kept() && self.block_holds_promise(stmts) {
            let list = format!("_js_live{}", self.live_count);
            self.live_count += 1;
            out.push(format!("{}{list} = []", pad(indent)));
            out.push(format!("{}try:", pad(indent)));
            self.live_lists.push(list.clone());
            self.block_body(stmts, indent + 1, out);
            self.live_lists.pop();
            out.push(format!("{}except Exception:", pad(indent)));
            out.push(format!("{}_js_unobserved({list})", pad(indent + 1)));
            out.push(format!("{}raise", pad(indent + 1)));
            return;
        }
        self.block_body(stmts, indent, out);
    }

    /// J103-UX (F3): a top-level `const` of `stmts` bound to a promise (`is_promise_expr`, plus
    /// what the block itself makes one before it: a promise `const` read as an alias, the call
    /// of an async arrow it holds in a `const`, a chain on either).
    fn block_holds_promise(&self, stmts: &[Statement<'_>]) -> bool {
        let mut arrows: HashSet<&str> = HashSet::new();
        let mut promises: HashSet<&str> = HashSet::new();
        let mut found = false;
        for s in stmts {
            let Statement::VariableDeclaration(v) = s else {
                continue;
            };
            if v.kind != VariableDeclarationKind::Const {
                continue;
            }
            for d in &v.declarations {
                let (BindingPattern::BindingIdentifier(id), Some(init)) = (&d.id, &d.init) else {
                    continue;
                };
                if let Expression::ArrowFunctionExpression(a) = strip(init)
                    && a.r#async
                {
                    arrows.insert(id.name.as_str());
                } else if self.promise_init(init, &arrows, &promises) {
                    promises.insert(id.name.as_str());
                    found = true;
                }
            }
        }
        found
    }

    fn promise_init(
        &self,
        e: &Expression<'_>,
        arrows: &HashSet<&str>,
        promises: &HashSet<&str>,
    ) -> bool {
        match strip(e) {
            Expression::Identifier(id) if promises.contains(id.name.as_str()) => true,
            Expression::CallExpression(c) => match strip(&c.callee) {
                Expression::Identifier(id) if arrows.contains(id.name.as_str()) => true,
                Expression::StaticMemberExpression(m)
                    if matches!(m.property.name.as_str(), "then" | "catch" | "finally")
                        && self.promise_init(&m.object, arrows, promises) =>
                {
                    true
                }
                _ => self.is_promise_expr(e),
            },
            _ => self.is_promise_expr(e),
        }
    }

    fn block_body(&mut self, stmts: &[Statement<'_>], indent: usize, out: &mut Vec<String>) {
        let mark = self.narrow.len();
        for (at, s) in stmts.iter().enumerate() {
            // J103-U2: `if (typeof x !== 'number') <leaves>` and the rest of the block: the rest
            // split on the exact type of `x` (`split_number`).
            if let Statement::IfStatement(i) = s
                && i.alternate.is_none()
                && at + 1 < stmts.len()
                && self.breaks.last() != Some(&BreakTarget::Switch)
                && leaves(&i.consequent)
                && let Some((key, x, false)) = self.number_guard(&i.test)
                && stmts_size(&stmts[at + 1..]) <= SPLIT_MAX_STATEMENTS
            {
                let start = out.len();
                let saved_pre = std::mem::take(&mut self.pre);
                let saved_indent = std::mem::replace(&mut self.cur_indent, indent);
                self.condition(&i.test);
                self.split_number(key, &x, Region::Rest(&stmts[at + 1..]), None, indent, out);
                out.push(format!("{}else:", pad(indent)));
                let depth = self.narrow.len();
                self.narrow_on(&i.test, true);
                self.body(&i.consequent, indent + 1, out);
                self.narrow.truncate(depth);
                self.cur_indent = saved_indent;
                let pre = std::mem::replace(&mut self.pre, saved_pre);
                if !pre.is_empty() {
                    out.splice(start..start, pre);
                }
                break;
            }
            // J103-U3: `if (T) <leaves>` and the rest of the block, `T` an `object_guard` on `x`
            // false for a `dict`: the rest under `x: dict`, then `elif T: <leaves>`, then the rest
            // as before.
            if let Statement::IfStatement(i) = s
                && i.alternate.is_none()
                && at + 1 < stmts.len()
                && self.breaks.last() != Some(&BreakTarget::Switch)
                && leaves(&i.consequent)
                && let Some((key, _, false)) = self.object_guard(&i.test, i.span.start)
                && stmts_size(&stmts[at + 1..]) <= SPLIT_MAX_STATEMENTS
            {
                let start = out.len();
                let saved_pre = std::mem::take(&mut self.pre);
                let saved_indent = std::mem::replace(&mut self.cur_indent, indent);
                let x = match &key {
                    Key::Var { name, .. } => py_name(name, false, false),
                    Key::Ret { .. } => unreachable!("object_guard answers a binding"),
                };
                let depth = self.narrow.len();
                let (lines, gained) = self.dict_copy(&x, |me, lines| {
                    lines.push(format!("{}if type({x}) is dict:", pad(indent)));
                    me.narrow_on(&i.test, false);
                    me.narrow.push((key.clone(), Fact::dict()));
                    me.lower_region(&Region::Rest(&stmts[at + 1..]), indent + 1, lines);
                    me.narrow.truncate(depth);
                });
                if !gained {
                    // Nothing read as a `dict`: the block as before.
                    self.cur_indent = saved_indent;
                    self.pre = saved_pre;
                    self.stmt(s, indent, out);
                    if exits(&i.consequent) {
                        self.narrow_on(&i.test, false);
                    }
                    continue;
                }
                out.extend(lines);
                let test = self.condition(&i.test);
                out.push(format!("{}elif {test}:", pad(indent)));
                self.narrow_on(&i.test, true);
                self.body(&i.consequent, indent + 1, out);
                self.narrow.truncate(depth);
                out.push(format!("{}else:", pad(indent)));
                self.narrow_on(&i.test, false);
                self.lower_region(&Region::Rest(&stmts[at + 1..]), indent + 1, out);
                self.narrow.truncate(depth);
                self.cur_indent = saved_indent;
                let pre = std::mem::replace(&mut self.pre, saved_pre);
                if !pre.is_empty() {
                    out.splice(start..start, pre);
                }
                break;
            }
            self.stmt(s, indent, out);
            // J87: after `if (<test>) <exits>`, the rest of the block runs only when the test
            // was false.
            if let Statement::IfStatement(i) = s
                && i.alternate.is_none()
                && exits(&i.consequent)
            {
                self.narrow_on(&i.test, false);
            }
        }
        self.narrow.truncate(mark);
    }

    /// A nested body: always at least one line.
    fn body(&mut self, s: &Statement<'_>, indent: usize, out: &mut Vec<String>) {
        let start = out.len();
        match s {
            Statement::BlockStatement(b) => self.block(&b.body, indent, out),
            other => self.stmt(other, indent, out),
        }
        if out.len() == start {
            out.push(format!("{}pass", pad(indent)));
        }
    }

    fn stmt(&mut self, s: &Statement<'_>, indent: usize, out: &mut Vec<String>) {
        // J88-2: an arrow function used as a value inside this statement is a nested `def`
        // emitted just before it (`pre`); a statement nested inside keeps its own.
        let start = out.len();
        let saved_pre = std::mem::take(&mut self.pre);
        let saved_indent = std::mem::replace(&mut self.cur_indent, indent);
        self.stmt_inner(s, indent, out);
        self.cur_indent = saved_indent;
        let pre = std::mem::replace(&mut self.pre, saved_pre);
        if !pre.is_empty() {
            out.splice(start..start, pre);
        }
    }

    fn stmt_inner(&mut self, s: &Statement<'_>, indent: usize, out: &mut Vec<String>) {
        let p = pad(indent);
        match s {
            Statement::ExpressionStatement(e) => match &e.expression {
                Expression::AssignmentExpression(a) => self.assignment(a, indent, out),
                // J89-4a: `yield <value>;` in a module generator: Python's `yield`, whose value
                // (what a `next(v)` would send) is discarded as the statement discards it.
                // Not inside a `try`: a `break` out of a JS `for-of` closes the generator at once
                // (its `finally` runs, no `catch` sees it), where Python closes it when it is
                // collected, with a GeneratorExit raised at the `yield`.
                Expression::YieldExpression(y)
                    if self.in_generator
                        && !y.delegate
                        && y.argument.is_some()
                        && self.try_depth == 0 =>
                {
                    let arg = y.argument.as_ref().expect("checked above");
                    let value = self.expr(arg);
                    self.yields += 1;
                    out.push(format!("{p}yield {}", value.code));
                }
                Expression::UpdateExpression(u) => {
                    self.refuse(u.span, "update expression (++/--)");
                }
                other => {
                    self.statement_call = matches!(other, Expression::CallExpression(_));
                    // J90-PF: the call's statement form first; else `expr`'s own (`hot`).
                    let since = self.fact_seq;
                    let value = self.expr_inner(other);
                    self.statement_call = false;
                    match self.hot_stmt(&value.code, &p, since) {
                        Some(lines) => out.extend(lines),
                        None => {
                            let value = self.hot(value, since);
                            out.push(format!("{p}{}", value.code));
                        }
                    }
                }
            },
            Statement::VariableDeclaration(v) => self.var_decl(v, indent, out),
            // J89-4a: in a generator, `return;` ends it; a value it would return is refused (no
            // compiled consumer reads it).
            Statement::ReturnStatement(r) if self.in_generator => {
                if r.argument.is_some() {
                    self.refuse(r.span, "return with a value in a generator function");
                } else {
                    out.push(format!("{p}return"));
                }
            }
            // J103-U4: a constructor's `return;` ends `__init__` (which answers `None`); a value
            // returned from an Error subclass's constructor is refused (JS would answer it from
            // `new`).
            Statement::ReturnStatement(r)
                if let Some((depth, is_error)) = self.ctor
                    && depth == self.rets.len()
                    && (is_error || r.argument.is_none()) =>
            {
                if r.argument.is_some() {
                    self.refuse(r.span, "return of a value in a constructor");
                } else {
                    out.push(format!("{p}return"));
                }
            }
            Statement::ReturnStatement(r) => match &r.argument {
                Some(arg) => {
                    // J91-3 (#341): `return x` hands the caller `x` (`Seal::Return`).
                    self.seal_next(arg, Seal::Return);
                    let value = self.expr(arg);
                    self.observe_return(value.fact());
                    self.unobserved_before(r.span);
                    out.push(format!("{p}return {}", value.code));
                }
                None => {
                    self.observe_return(Fact::default());
                    self.unobserved_before(r.span);
                    out.push(format!("{p}return _JS_UNDEFINED"));
                }
            },
            // J103-U3: `if (T) A else B`, `T` an `object_guard` on `x`: first the branch a `dict`
            // takes, under `x: dict`, then the statement as before, its `if` an `elif`. `T` reads
            // only `x` and calls only `Array.isArray`, so not evaluating it for a `dict` is not
            // observable.
            Statement::IfStatement(i)
                if let Some((key, x, when)) = self.object_guard(&i.test, i.span.start)
                    && let Some(taken) = if when {
                        Some(&i.consequent)
                    } else {
                        i.alternate.as_ref()
                    }
                    && stmt_size(taken) <= SPLIT_MAX_STATEMENTS =>
            {
                let (lines, gained) = self.dict_copy(&x, |me, lines| {
                    me.dict_branch(&key, &i.test, when, taken, indent, lines);
                });
                // A copy that read nothing as a `dict` is dropped: the statement as before.
                if gained {
                    out.extend(lines);
                }
                let start = out.len();
                let saved = self.dict_split_general.replace(i.span.start);
                self.stmt_inner(s, indent, out);
                self.dict_split_general = saved;
                if !gained {
                    return;
                }
                let head = format!("{p}if ");
                if out.get(start).is_some_and(|l| l.starts_with(&head)) {
                    out[start] = format!("{p}elif {}", &out[start][head.len()..]);
                } else {
                    // Not an `if` line first (a lowering that writes another statement): the
                    // general copy, as it is, under `else:`.
                    for line in &mut out[start..] {
                        if !line.is_empty() {
                            line.insert_str(0, "    ");
                        }
                    }
                    out.insert(start, format!("{p}else:"));
                    if out.len() == start + 1 {
                        out.push(format!("{p}    pass"));
                    }
                }
            }
            // J103-U2: `if (typeof x === 'number') N else O` (or `!==` with `N` the alternate):
            // `N` split on the exact type of `x` (`split_number`), then `O`.
            Statement::IfStatement(i)
                if let Some((key, x, positive)) = self.number_guard(&i.test)
                    && let Some(number) = if positive {
                        Some(&i.consequent)
                    } else {
                        i.alternate.as_ref()
                    }
                    && stmt_size(number) <= SPLIT_MAX_STATEMENTS =>
            {
                self.condition(&i.test);
                let narrow = positive.then_some(&i.test);
                self.split_number(key, &x, Region::Body(number), narrow, indent, out);
                let mark = self.narrow.len();
                if !positive {
                    out.push(format!("{p}else:"));
                    self.narrow_on(&i.test, true);
                    self.body(&i.consequent, indent + 1, out);
                    self.narrow.truncate(mark);
                    return;
                }
                let mut alternate = i.alternate.as_ref();
                while let Some(alt) = alternate {
                    if let Statement::IfStatement(next) = alt {
                        let test = self.condition(&next.test);
                        out.push(format!("{p}elif {test}:"));
                        self.narrow_on(&next.test, true);
                        self.body(&next.consequent, indent + 1, out);
                        self.narrow.truncate(mark);
                        alternate = next.alternate.as_ref();
                    } else {
                        out.push(format!("{p}else:"));
                        self.narrow_on(&i.test, false);
                        self.body(alt, indent + 1, out);
                        self.narrow.truncate(mark);
                        alternate = None;
                    }
                }
            }
            Statement::IfStatement(i) => {
                let test = self.condition(&i.test);
                out.push(format!("{p}if {test}:"));
                // J87: the consequent runs only when the test was true.
                let mark = self.narrow.len();
                self.narrow_on(&i.test, true);
                self.body(&i.consequent, indent + 1, out);
                self.narrow.truncate(mark);
                if let Some(alt) = &i.alternate
                    && !matches!(alt, Statement::IfStatement(_))
                {
                    out.push(format!("{p}else:"));
                    self.narrow_on(&i.test, false);
                    self.body(alt, indent + 1, out);
                    self.narrow.truncate(mark);
                    return;
                }
                let mut alternate = i.alternate.as_ref();
                while let Some(alt) = alternate {
                    if let Statement::IfStatement(next) = alt {
                        let test = self.condition(&next.test);
                        out.push(format!("{p}elif {test}:"));
                        // J103-U2: the consequent of an `else if` runs only when its test was true.
                        let mark = self.narrow.len();
                        self.narrow_on(&next.test, true);
                        self.body(&next.consequent, indent + 1, out);
                        self.narrow.truncate(mark);
                        alternate = next.alternate.as_ref();
                    } else {
                        out.push(format!("{p}else:"));
                        self.body(alt, indent + 1, out);
                        alternate = None;
                    }
                }
            }
            Statement::WhileStatement(w) => {
                let test = self.condition(&w.test);
                out.push(format!("{p}while {test}:"));
                self.breaks.push(BreakTarget::Loop);
                self.body(&w.body, indent + 1, out);
                self.breaks.pop();
            }
            // J86: `for (;;)` only; a C-style loop with a clause stays refused.
            Statement::ForStatement(f)
                if f.init.is_none() && f.test.is_none() && f.update.is_none() =>
            {
                out.push(format!("{p}while True:"));
                self.breaks.push(BreakTarget::Loop);
                self.body(&f.body, indent + 1, out);
                self.breaks.pop();
            }
            // J87-3: a C-style loop with a `let` init, a test and an assignment update.
            Statement::ForStatement(f) => self.c_for(f, indent, out),
            Statement::TryStatement(t) => self.try_stmt(t, indent, out),
            Statement::SwitchStatement(sw) => self.switch(sw, indent, out),
            // J87-3: `throw e` inside `catch (e)` rethrows what was caught, as it is.
            Statement::ThrowStatement(t)
                if matches!(strip(&t.argument), Expression::Identifier(id)
                    if self.catch_params.iter().any(|(name, _)| name == id.name.as_str())) =>
            {
                let Expression::Identifier(id) = strip(&t.argument) else {
                    unreachable!("matched above")
                };
                let caught = self
                    .catch_params
                    .iter()
                    .rev()
                    .find(|(name, _)| name == id.name.as_str())
                    .map(|(_, tmp)| tmp.clone())
                    .expect("matched above");
                self.unobserved_before(t.span);
                out.push(format!("{p}raise {caught}"));
            }
            Statement::ThrowStatement(t) => {
                let value = self.expr(&t.argument);
                self.unobserved_before(t.span);
                if self.is_error_construction(&t.argument) {
                    out.push(format!("{p}raise {}", value.code));
                } else {
                    out.push(format!("{p}raise _js_throw({})", value.code));
                }
            }
            Statement::ForOfStatement(f) => self.for_of(f, indent, out),
            Statement::BlockStatement(b) => self.block(&b.body, indent, out),
            Statement::BreakStatement(b) => {
                if b.label.is_some() {
                    self.refuse(b.span, "labelled break");
                } else if self.breaks.last() == Some(&BreakTarget::Switch) {
                    self.refuse(b.span, "break that does not end its switch case");
                } else {
                    self.unobserved_before(b.span);
                    out.push(format!("{p}break"));
                }
            }
            Statement::ContinueStatement(c) => {
                if c.label.is_some() {
                    self.refuse(c.span, "labelled continue");
                } else {
                    self.unobserved_before(c.span);
                    out.push(format!("{p}continue"));
                }
            }
            Statement::EmptyStatement(_) => {}
            Statement::TSTypeAliasDeclaration(_) | Statement::TSInterfaceDeclaration(_) => {}
            Statement::FunctionDeclaration(f) => {
                self.refuse(f.span, "nested function declaration");
            }
            Statement::LabeledStatement(l) => {
                // Refused, but its body is still walked so a `break label` inside is named too.
                self.refuse(l.span, "labelled statement");
                self.body(&l.body, indent, &mut Vec::new());
            }
            other => {
                self.refuse(other.span(), statement_kind(other));
            }
        }
    }

    /// J103-U3: `dict_read`, counting a read of a name the current `split_dict` copy proves.
    fn dict_read(&mut self, object: &Py, key: &str) -> Option<Py> {
        let read = dict_read(object, key)?;
        if self.dict_split_names.contains(&object.code) {
            self.dict_split_hits += 1;
        }
        Some(read)
    }

    /// J103-U3: lower `f` as a `split_dict` copy proving `x` a `dict`: its lines, and whether it
    /// read `x` (or an alias) as one at least once. A copy that does not gains nothing and is
    /// dropped by the caller (its refusals with it: the general copy records the same ones).
    fn dict_copy(
        &mut self,
        x: &str,
        f: impl FnOnce(&mut Self, &mut Vec<String>),
    ) -> (Vec<String>, bool) {
        let names = std::mem::replace(&mut self.dict_split_names, vec![x.to_string()]);
        let hits = std::mem::replace(&mut self.dict_split_hits, 0);
        let refusals = self.refusals.len();
        let mut lines = Vec::new();
        f(self, &mut lines);
        let gained = self.dict_split_hits > 0;
        if !gained {
            self.refusals.truncate(refusals);
        }
        self.dict_split_names = names;
        self.dict_split_hits = hits;
        (lines, gained)
    }

    /// J103-U3: the arguments of `BigInt(...)` are exactly `Math.trunc(y)`, `y` a name whose read
    /// is proven a finite float (and not optimistic): `y`'s Python code.
    fn finite_float_trunc(&mut self, args: &[Argument<'_>]) -> Option<String> {
        let [arg] = args else { return None };
        let Expression::CallExpression(t) = strip(arg.as_expression()?) else {
            return None;
        };
        let Expression::StaticMemberExpression(m) = strip(&t.callee) else {
            return None;
        };
        if t.optional
            || m.optional
            || m.property.name != "trunc"
            || !matches!(strip(&m.object), Expression::Identifier(o) if o.name == "Math")
            || self.is_local("Math")
        {
            return None;
        }
        let [inner] = t.arguments.as_slice() else {
            return None;
        };
        let inner = inner.as_expression()?;
        if !matches!(strip(inner), Expression::Identifier(_)) {
            return None;
        }
        let y = self.expr(inner);
        (y.is_f64 && y.is_num && y.is_double && y.is_finite && !y.top && is_name(&y.code))
            .then_some(y.code)
    }

    /// J103-U3 (J103-D9 design (c)): a test that contains `typeof x === 'object'` (or `!==`) and is
    /// otherwise made only of `typeof x` against a string, `x` against `null` / `undefined`,
    /// `Array.isArray(x)`, `!`, `&&` and `||`, all of one local binding `x` nothing assigns: its
    /// key, its Python name, and the value the whole test has when `type(x) is dict` (every part
    /// is then decided: `typeof` says `object`, `x` is neither nullish nor an array). Not when `x`
    /// is already proven a `dict`, nor for the statement `split_dict` is lowering generally.
    fn object_guard(&mut self, test: &Expression<'_>, span: u32) -> Option<(Key, String, bool)> {
        if self.dict_split_general == Some(span) {
            return None;
        }
        let name = typeof_object_name(test)?;
        if !self.is_scoped(&name) || self.catch_params.iter().any(|(n, _)| *n == name) {
            return None;
        }
        if self.is_local("Array") || self.is_local("undefined") {
            return None;
        }
        let when = dict_decides(test, &name)?;
        let Expression::Identifier(_) = find_typeof_arg(test)? else {
            return None;
        };
        let key = self.narrowable(find_typeof_arg(test)?)?;
        if self.current(&key).is_some_and(|f| !f.top && f.dict_) {
            return None;
        }
        Some((key, py_name(&name, false, false), when))
    }

    /// J103-U3: the branch a `dict` takes through `if (<object_guard>) ...`, under `x: dict`.
    fn dict_branch(
        &mut self,
        key: &Key,
        test: &Expression<'_>,
        when: bool,
        body: &Statement<'_>,
        indent: usize,
        out: &mut Vec<String>,
    ) {
        let x = match key {
            Key::Var { name, .. } => py_name(name, false, false),
            Key::Ret { .. } => unreachable!("object_guard answers a binding"),
        };
        out.push(format!("{}if type({x}) is dict:", pad(indent)));
        let mark = self.narrow.len();
        self.narrow_on(test, when);
        self.narrow.push((key.clone(), Fact::dict()));
        self.body(body, indent + 1, out);
        self.narrow.truncate(mark);
    }

    /// J103-U2: `typeof x === 'number'` / `!==` (either side), `x` a local binding nothing assigns
    /// (`narrowable`) and not already proven a safe int or a float: its key, its Python name, and
    /// whether the test is true for a number.
    fn number_guard(&mut self, test: &Expression<'_>) -> Option<(Key, String, bool)> {
        let Expression::BinaryExpression(b) = strip_parens(test) else {
            return None;
        };
        let positive = match b.operator {
            BinaryOperator::StrictEquality => true,
            BinaryOperator::StrictInequality => false,
            _ => return None,
        };
        for (side, other) in [(&b.left, &b.right), (&b.right, &b.left)] {
            let (Expression::UnaryExpression(u), Expression::StringLiteral(s)) =
                (strip_parens(side), strip_parens(other))
            else {
                continue;
            };
            if u.operator != UnaryOperator::Typeof || s.value.as_str() != Some("number") {
                continue;
            }
            let Expression::Identifier(id) = strip_parens(&u.argument) else {
                return None;
            };
            let name = id.name.as_str();
            if !self.is_scoped(name) || self.catch_params.iter().any(|(n, _)| n == name) {
                return None;
            }
            let key = self.narrowable(&u.argument)?;
            if self
                .current(&key)
                .is_some_and(|f| !f.top && (f.int_ || f.f64))
            {
                return None;
            }
            return Some((key, py_name(name, false, false), positive));
        }
        None
    }

    /// J103-U2 (J103-D9 design (a)): what runs when `x` is a number, three times, each under what
    /// its test proves of `x`:
    ///
    /// ```text
    /// if type(x) is int and -2**53 <= x <= 2**53:   N   (x: int_, a safe int)
    /// elif type(x) is float:                       N   (x: f64)
    /// elif _js_is_number(x):                       N   (as before: an int past 2**53, a subclass)
    /// ```
    ///
    /// Each test implies `_js_is_number(x)`, and a bool fails `type(x) is int`, so exactly the
    /// values the guard admitted run `N`, and each copy only under facts its test checked. The
    /// caller emits the rest (`else:` ...). A refusal in the first two copies is one the third
    /// records too. `narrow`: the guard itself, narrowed true over each copy (as the general
    /// lowering does for a consequent).
    fn split_number(
        &mut self,
        key: Key,
        x: &str,
        region: Region<'_, '_>,
        narrow: Option<&Expression<'_>>,
        indent: usize,
        out: &mut Vec<String>,
    ) {
        let p = pad(indent);
        let refusals = self.refusals.len();
        let tests = [
            (
                format!("if type({x}) is int and -9007199254740992 <= {x} <= 9007199254740992:"),
                Some(Fact::int()),
            ),
            (format!("elif type({x}) is float:"), Some(Fact::f64())),
        ];
        for (test, fact) in tests {
            out.push(format!("{p}{test}"));
            let mark = self.narrow.len();
            if let Some(t) = narrow {
                self.narrow_on(t, true);
            }
            if let Some(fact) = fact {
                self.narrow.push((key.clone(), fact));
            }
            self.lower_region(&region, indent + 1, out);
            self.narrow.truncate(mark);
        }
        self.refusals.truncate(refusals);
        out.push(format!("{p}elif _js_is_number({x}):"));
        let mark = self.narrow.len();
        if let Some(t) = narrow {
            self.narrow_on(t, true);
        }
        self.lower_region(&region, indent + 1, out);
        self.narrow.truncate(mark);
    }

    /// J103-U2: a region `split_number` copies: a statement (a branch), or the rest of a block.
    fn lower_region(&mut self, region: &Region<'_, '_>, indent: usize, out: &mut Vec<String>) {
        match region {
            Region::Body(s) => self.body(s, indent, out),
            Region::Rest(stmts) => {
                let start = out.len();
                self.block(stmts, indent, out);
                if out.len() == start {
                    out.push(format!("{}pass", pad(indent)));
                }
            }
        }
    }

    /// J89-2: `x++`, `++x`, `x--` or `--x` whose value is unused, `x` a local name: `x` becomes
    /// `_js_inc(x)` / `_js_dec(x)` (ToNumeric, then plus or minus one: a string `"1"` becomes 2,
    /// where `x += 1` would concatenate), or `_js_num(x + 1)` when `x` is proven a number.
    fn update_stmt(&mut self, u: &UpdateExpression<'_>, indent: usize, out: &mut Vec<String>) {
        let SimpleAssignmentTarget::AssignmentTargetIdentifier(id) = &u.argument else {
            self.refuse(u.span, "update of anything but a local name");
            return;
        };
        let target = self.local_target(id.name.as_str(), id.span);
        if !target.is_num {
            self.check_carried(id.name.as_str(), &target);
        }
        let plus = u.operator == UpdateOperator::Increment;
        let code = if target.is_num {
            format!(
                "_js_num({} {} 1)",
                target.code,
                if plus { "+" } else { "-" }
            )
        } else {
            format!(
                "{}({})",
                if plus { "_js_inc" } else { "_js_dec" },
                target.code
            )
        };
        out.push(format!("{}{} = {code}", pad(indent), target.code));
    }

    /// J87-3: `for (let i = a; test; i -= 1) body` -> `i = a` / `while test:` / body / update. The
    /// init must be a `let` declaration (or absent), the update an assignment (or absent). A
    /// `continue` that would leave the body is refused: in JS it runs the update, and a Python
    /// `continue` would skip it. Closures in the body are refused as in any loop.
    fn c_for(&mut self, f: &ForStatement<'_>, indent: usize, out: &mut Vec<String>) {
        // J89-3: a counted loop over arrays it indexes by its variable gets a proven copy.
        if let Some(plan) = self.fast_loop_plan(f) {
            let Some(ForStatementInit::VariableDeclaration(v)) = &f.init else {
                unreachable!("fast_loop_plan matched a let init")
            };
            self.var_decl(v, indent, out);
            self.fast_loop(f, plan, indent, out);
            return;
        }
        self.c_for_loop(f, indent, out);
    }

    /// `c_for` after its init: the loop itself.
    fn c_for_loop(&mut self, f: &ForStatement<'_>, indent: usize, out: &mut Vec<String>) {
        let p = pad(indent);
        if f.init.is_none() && f.test.is_none() && f.update.is_none() {
            out.push(format!("{p}while True:"));
            self.breaks.push(BreakTarget::Loop);
            self.body(&f.body, indent + 1, out);
            self.breaks.pop();
            return;
        }
        match &f.init {
            None => {}
            Some(ForStatementInit::VariableDeclaration(_)) if self.fast_init_done => {
                self.fast_init_done = false;
            }
            Some(ForStatementInit::VariableDeclaration(v))
                if v.kind == VariableDeclarationKind::Let =>
            {
                self.var_decl(v, indent, out);
            }
            Some(other) => {
                self.refuse(
                    other.span(),
                    "C-style for loop init other than a let declaration",
                );
                return;
            }
        }
        // J89-2: `i++` / `++i` / `i--` / `--i` as the update (its value unused): `i` becomes
        // ToNumeric(i) + 1 (- 1), never a string concatenation (`_js_inc`).
        enum Update<'b, 'a> {
            Inc(&'b UpdateExpression<'a>),
            Assign(&'b AssignmentExpression<'a>),
        }
        let update = match &f.update {
            None => None,
            Some(Expression::UpdateExpression(u)) => Some(Update::Inc(u)),
            Some(Expression::AssignmentExpression(a)) => Some(Update::Assign(a)),
            Some(other) => {
                self.refuse(
                    other.span(),
                    "C-style for loop update other than an assignment",
                );
                return;
            }
        };
        let test = match &f.test {
            Some(test) => self.condition(test),
            None => "True".to_string(),
        };
        // J91-1 (#341): a counted loop's variable is an index in its body (`counter`), and its
        // update is Python's int `+` of the stride.
        let counter = self.counter(f);
        let narrowed = self.narrow.len();
        if let Some((key, _, _, _)) = &counter {
            self.narrow.push((key.clone(), Fact::idx()));
        }
        if !continues_out(&f.body) {
            out.push(format!("{p}while {test}:"));
            self.breaks.push(BreakTarget::Loop);
            self.body(&f.body, indent + 1, out);
            self.breaks.pop();
            self.narrow.truncate(narrowed);
            match (&counter, update) {
                (Some((_, name, step, span)), _) => {
                    self.counter_step(name, *step, *span, indent + 1, out)
                }
                (None, Some(Update::Inc(u))) => self.update_stmt(u, indent + 1, out),
                (None, Some(Update::Assign(a))) => self.assignment(a, indent + 1, out),
                (None, None) => {}
            }
            return;
        }
        // J89-4a: a `continue` that leaves the body runs the update and then the test, as JS's
        // `for` does. The update moves to the top of every iteration but the first, so a Python
        // `continue` reaches it: `first = True` / `while True:` / `if first: first = False` /
        // `else: <update>` / `if not (<test>): break` / the body.
        let first = format!("_js_first{}", self.tmp);
        self.tmp += 1;
        let (inner, deep) = (pad(indent + 1), pad(indent + 2));
        let mut body = Vec::new();
        self.breaks.push(BreakTarget::Loop);
        self.body(&f.body, indent + 1, &mut body);
        self.breaks.pop();
        self.narrow.truncate(narrowed);
        let mut step = Vec::new();
        match (&counter, update) {
            (Some((_, name, stride, span)), _) => {
                self.counter_step(name, *stride, *span, indent + 2, &mut step)
            }
            (None, Some(Update::Inc(u))) => self.update_stmt(u, indent + 2, &mut step),
            (None, Some(Update::Assign(a))) => self.assignment(a, indent + 2, &mut step),
            (None, None) => {}
        }
        if step.is_empty() {
            step.push(format!("{deep}pass"));
        }
        out.push(format!("{p}{first} = True"));
        out.push(format!("{p}while True:"));
        out.push(format!("{inner}if {first}:"));
        out.push(format!("{deep}{first} = False"));
        out.push(format!("{inner}else:"));
        out.extend(step);
        if test != "True" {
            out.push(format!("{inner}if not ({test}):"));
            out.push(format!("{deep}break"));
        }
        out.extend(body);
    }

    /// J91-1 (#341): `for (let i = L; i < B; i += S)` (or `i = i + S`, `i++`, `++i`) is a COUNTED
    /// loop when `L` is a whole literal in `[0, IDX_MAX]`, `S` a whole literal in `[1, 2**20]`, `B`
    /// an expression `idx_bound` proves an index wherever the test reads it, and the update is the
    /// only assignment to `i` inside the statement (`Assume::assign_spans`; the `let` is scoped to
    /// the statement, so the body, its closures and the test assign it nowhere). Then in the body `0 <= i < B <= IDX_MAX`: `i` starts at `L >= 0`,
    /// only the update moves it, upward, and the body runs only where the test just held. `i` is an
    /// int throughout (an int literal, then an int plus an int), and the update's `i + S` is at most
    /// `IDX_MAX - 1 + 2**20 < 2**53`, so Python's int `+` is the double sum JS computes. The key,
    /// source name, stride and the update target's span start.
    fn counter(&mut self, f: &ForStatement<'_>) -> Option<(Key, String, u64, u32)> {
        let Some(ForStatementInit::VariableDeclaration(v)) = &f.init else {
            return None;
        };
        if v.kind != VariableDeclarationKind::Let || v.declarations.len() != 1 {
            return None;
        }
        let d = &v.declarations[0];
        let BindingPattern::BindingIdentifier(id) = &d.id else {
            return None;
        };
        let name = id.name.as_str();
        let whole = |e: &Expression<'_>, lo: f64, hi: f64| {
            matches!(strip(e), Expression::NumericLiteral(n)
                if n.value.fract() == 0.0 && n.value >= lo && n.value <= hi)
        };
        if !d
            .init
            .as_ref()
            .is_some_and(|e| whole(e, 0.0, crate::types::IDX_MAX as f64))
        {
            return None;
        }
        let Some(Expression::BinaryExpression(test)) = f.test.as_ref().map(strip) else {
            return None;
        };
        if test.operator != BinaryOperator::LessThan
            || !matches!(strip(&test.left), Expression::Identifier(l) if l.name == name)
            || !self.idx_bound(&test.right)
        {
            return None;
        }
        let is_var =
            |e: &Expression<'_>| matches!(strip(e), Expression::Identifier(x) if x.name == name);
        let stride = |e: &Expression<'_>| -> Option<u64> {
            whole(e, 1.0, (1u64 << 20) as f64).then(|| match strip(e) {
                Expression::NumericLiteral(n) => n.value as u64,
                _ => unreachable!("whole matched a literal"),
            })
        };
        let (step, span) = match f.update.as_ref()? {
            Expression::UpdateExpression(u) if u.operator == UpdateOperator::Increment => {
                match &u.argument {
                    SimpleAssignmentTarget::AssignmentTargetIdentifier(x) if x.name == name => {
                        (1, x.span.start)
                    }
                    _ => return None,
                }
            }
            Expression::AssignmentExpression(a) => {
                let AssignmentTarget::AssignmentTargetIdentifier(x) = &a.left else {
                    return None;
                };
                if x.name != name {
                    return None;
                }
                let step = match a.operator {
                    AssignmentOperator::Addition => stride(&a.right)?,
                    AssignmentOperator::Assign => match strip(&a.right) {
                        Expression::BinaryExpression(b)
                            if b.operator == BinaryOperator::Addition && is_var(&b.left) =>
                        {
                            stride(&b.right)?
                        }
                        _ => return None,
                    },
                    _ => return None,
                };
                (step, x.span.start)
            }
            _ => return None,
        };
        // The `let` of a `for` is visible only inside the statement, so an assignment to this
        // binding lies inside its span; one there to another binding of the name (a nested `let i`
        // shares the function's key) only makes the test fail, which is safe.
        let key = self.var_key(name)?;
        let (lo, hi) = (f.span.start, f.span.end);
        let only = self.assume.assign_spans.get(&key).is_some_and(|spans| {
            let inside: Vec<u32> = spans.range(lo..hi).copied().collect();
            inside == [span]
        });
        only.then(|| (key, name.to_string(), step, span))
    }

    /// J91-1: a counted loop's bound is an index wherever the test reads it: a whole literal in
    /// `[0, IDX_MAX]`, a name (local or module `const`) proven one, or `.length` of a name proven a
    /// list or a `str` (`len_idx`). A binding's fact holds at every read, the test's included.
    fn idx_bound(&mut self, e: &Expression<'_>) -> bool {
        let fact_of = |me: &mut Self, name: &str| -> Option<Fact> {
            let key = me.var_key(name)?;
            me.current(&key).filter(|f| !f.top)
        };
        match strip(e) {
            Expression::NumericLiteral(n) => {
                n.value.fract() == 0.0 && n.value >= 0.0 && n.value <= crate::types::IDX_MAX as f64
            }
            Expression::Identifier(id) => fact_of(self, id.name.as_str()).is_some_and(|f| f.idx),
            Expression::StaticMemberExpression(m) if m.property.name == "length" => {
                match strip(&m.object) {
                    Expression::Identifier(id) if self.typed_array(&m.object).is_none() => {
                        fact_of(self, id.name.as_str()).is_some_and(|f| f.list || f.str_)
                    }
                    _ => false,
                }
            }
            _ => false,
        }
    }

    /// J91-1: a counted loop's update, `i = i + S` (Python's int `+`; `counter` proves it exact),
    /// recorded as the assignment it is (`local_target`) of a safe int.
    fn counter_step(
        &mut self,
        name: &str,
        step: u64,
        span: u32,
        indent: usize,
        out: &mut Vec<String>,
    ) {
        let target = self.local_target(name, Span::new(span, span));
        self.bind(name, Fact::int());
        out.push(format!(
            "{}{} = {} + {step}",
            pad(indent),
            target.code,
            target.code
        ));
    }

    /// J89-3: `for (let i = a; i < b; i += 1) body` (or `i++` / `++i`) whose body can be proven
    /// to index arrays only in range and read only numbers from them, given a check made once
    /// before the loop: `i` is an int with `0 <= i`, `b` an int no larger than the length of every
    /// array the body indexes by `i`, each plain array so read holds proven numbers over `[i, b)`
    /// (`_js_doubles`), and each `const` or parameter the body uses as an operand of arithmetic or a
    /// comparison is a proven number. Nothing in the body may change any of that: it assigns
    /// neither `i`, nor `b`, nor those arrays, writes only Float64Array elements at `i` and locals,
    /// pushes only onto fresh local arrays, and calls only adapters and `Math` functions (so no
    /// compiled or caller code runs while it loops); no closure, no other member read, no nested
    /// loop. `None`: the loop is lowered once, as before.
    fn fast_loop_plan(&mut self, f: &ForStatement<'_>) -> Option<LoopPlan> {
        if self.in_fallback > 0 {
            return None;
        }
        let Some(ForStatementInit::VariableDeclaration(v)) = &f.init else {
            return None;
        };
        if v.kind != VariableDeclarationKind::Let || v.declarations.len() != 1 {
            return None;
        }
        let d = &v.declarations[0];
        let BindingPattern::BindingIdentifier(id) = &d.id else {
            return None;
        };
        d.init.as_ref()?;
        let var = id.name.to_string();
        // The test: `i < b`.
        let Some(Expression::BinaryExpression(test)) = f.test.as_ref().map(strip) else {
            return None;
        };
        if test.operator != BinaryOperator::LessThan
            || !matches!(strip(&test.left), Expression::Identifier(l) if l.name == var.as_str())
        {
            return None;
        }
        // The update: `i += 1`, `i = i + 1`, `i++`, `++i`; J90-P3: or a stride `i += S` /
        // `i = i + S`, `S` a positive whole-number literal or a module `const` bound to one.
        let stride = |e: &Expression<'_>| self.int_literal(e).filter(|s| *s >= 1);
        let is_var = |e: &Expression<'_>| matches!(strip(e), Expression::Identifier(x) if x.name == var.as_str());
        let step = match f.update.as_ref() {
            Some(Expression::UpdateExpression(u))
                if u.operator == UpdateOperator::Increment
                    && matches!(&u.argument, SimpleAssignmentTarget::AssignmentTargetIdentifier(x) if x.name == var.as_str()) =>
            {
                Some(1)
            }
            Some(Expression::AssignmentExpression(a)) if matches!(&a.left, AssignmentTarget::AssignmentTargetIdentifier(x) if x.name == var.as_str()) => {
                match a.operator {
                    AssignmentOperator::Addition => stride(&a.right),
                    AssignmentOperator::Assign => match strip(&a.right) {
                        Expression::BinaryExpression(b)
                            if b.operator == BinaryOperator::Addition && is_var(&b.left) =>
                        {
                            stride(&b.right)
                        }
                        _ => None,
                    },
                    _ => None,
                }
            }
            _ => None,
        };
        let step = step?;
        let mut scan = LoopScan {
            var: var.clone(),
            ..LoopScan::default()
        };
        if !self.scan_stmt(&f.body, &mut scan) || scan.assigned.contains(&var) {
            return None;
        }
        // The bound: a name the body does not assign, a literal, or a Float64Array's length.
        let (bound, bound_name) = match strip(&test.right) {
            Expression::Identifier(b) => {
                let name = b.name.to_string();
                if name == var
                    || scan.assigned.contains(&name)
                    || scan.declared.contains(&name)
                    || !(self.is_scoped(&name) || self.module_consts.contains(&name))
                    || self.typed_array(&test.right).is_some()
                {
                    return None;
                }
                let py = if self.is_scoped(&name) {
                    py_name(&name, false, false)
                } else {
                    self.globals.get(&name)?.clone()
                };
                (py, Some(py_name(&name, false, false)))
            }
            Expression::NumericLiteral(n) if n.value >= 0.0 && n.value.fract() == 0.0 => {
                (py_number(n.value)?, None)
            }
            Expression::StaticMemberExpression(m) if m.property.name == "length" => {
                let name = self.typed_array(&m.object)?;
                (format!("len({})", py_name(&name, false, false)), None)
            }
            _ => return None,
        };
        for x in &scan.plain {
            if scan.assigned.contains(x)
                || scan.declared.contains(x)
                || scan.pushed.contains(x)
                || scan.filled.contains(x)
                || !self.is_scoped(x)
            {
                return None;
            }
        }
        for x in &scan.filled {
            if scan.assigned.contains(x) || scan.declared.contains(x) || scan.pushed.contains(x) {
                return None;
            }
        }
        // J90-P: an array whose `.length` the body reads keeps that length through the loop: the
        // body neither assigns it nor pushes onto it nor stores past its end, and calls no code
        // that could (adapters and `Math` only).
        for x in &scan.measured {
            if *x == var
                || scan.assigned.contains(x)
                || scan.declared.contains(x)
                || scan.pushed.contains(x)
                || scan.filled.contains(x)
                || !self.is_scoped(x)
            {
                return None;
            }
        }
        // Each operand name the body neither declares nor assigns is checked a number before the
        // loop, unless it is one already.
        let mut speculated = Vec::new();
        let mut carried = Vec::new();
        for name in &scan.numeric {
            if *name == var || scan.declared.contains(name) || !self.is_scoped(name) {
                continue;
            }
            if scan.assigned.contains(name) {
                carried.push(name.clone());
                continue;
            }
            let key = self.var_key(name)?;
            let proven = self.current(&key).is_some_and(|f| f.num && !f.top);
            if !proven {
                speculated.push(name.clone());
            }
        }
        if scan.typed.is_empty()
            && scan.plain.is_empty()
            && scan.filled.is_empty()
            && speculated.is_empty()
        {
            return None;
        }
        // J90-P3: an array read only as a value is bounds-checked alone (its elements may be
        // anything: each read proves nothing about its element).
        let (plain, pass): (BTreeSet<String>, BTreeSet<String>) = scan
            .plain
            .into_iter()
            .partition(|x| scan.numeric_arrays.contains(x));
        Some(LoopPlan {
            var,
            bound,
            bound_name,
            typed: scan.typed.into_iter().collect(),
            plain,
            filled: scan.filled.into_iter().collect(),
            measured: scan.measured.into_iter().collect(),
            step,
            offsets: scan.offsets.into_iter().collect(),
            pass,
            speculated,
            carried,
            declared: scan.declared,
        })
    }

    /// J89-3: the counted loop `plan` describes, twice: under its guard, as a Python `for` over a
    /// `range` whose body reads and writes the arrays directly (the proven copy, lowered under the
    /// facts the guard checked); otherwise the general loop `c_for_loop` lowers, unchanged. The
    /// init is already emitted.
    fn fast_loop(
        &mut self,
        f: &ForStatement<'_>,
        plan: LoopPlan,
        indent: usize,
        out: &mut Vec<String>,
    ) {
        let start = out.len();
        let refusals = self.refusals.len();
        if plan.carried.is_empty() || !self.fast_copy(f, &plan, true, indent, out) {
            out.truncate(start);
            self.fast_copy(f, &plan, false, indent, out);
        }
        // A refusal in the copy is one the general loop below records too.
        self.refusals.truncate(refusals);
        out.push(format!("{}else:", pad(indent)));
        self.fast_init_done = true;
        self.in_fallback += 1;
        self.c_for_loop(f, indent + 1, out);
        self.in_fallback -= 1;
        self.fast_init_done = false;
    }

    /// J89-3: the guard and the proven copy of `fast_loop`. With `carry`, the outer `let`s the body
    /// assigns are checked numbers before the loop too and read as numbers inside it; false when an
    /// assignment in the copy then gives one a value not proven a number (the caller lowers the
    /// copy again without them).
    fn fast_copy(
        &mut self,
        f: &ForStatement<'_>,
        plan: &LoopPlan,
        carry: bool,
        indent: usize,
        out: &mut Vec<String>,
    ) -> bool {
        let p = pad(indent);
        let i = py_name(&plan.var, false, false);
        let b = plan.bound.clone();
        let mut guard = vec![format!("type({i}) is int"), format!("0 <= {i}")];
        if plan.bound_name.is_some() {
            guard.push(format!("type({b}) is int"));
        }
        for t in &plan.typed {
            guard.push(format!("{b} <= len({})", py_name(t, false, false)));
        }
        // J90-P3: the last index a read `x[i + c]` reaches is `last + c`, `last` the largest
        // value `range(i, b, step)` takes (none when `b <= i`).
        let step = plan.step;
        let in_range = |x: &str, c: u64| -> String {
            if step == 1 {
                if c == 0 {
                    format!("{b} <= len({x})")
                } else {
                    format!("{b} + {c} <= len({x})")
                }
            } else {
                let plus = if c == 0 {
                    String::new()
                } else {
                    format!(" + {c}")
                };
                format!("({b} <= {i} or {i} + ({b} - 1 - {i}) // {step} * {step}{plus} < len({x}))")
            }
        };
        for x in &plan.plain {
            let c = plan.offsets.get(x).copied().unwrap_or(0);
            let x = py_name(x, false, false);
            guard.push(format!("type({x}) is list"));
            guard.push(in_range(&x, c));
            if step == 1 && c == 0 {
                guard.push(format!("_js_doubles({x}, {i}, {b})"));
            } else if step == 1 {
                guard.push(format!("_js_doubles({x}, {i}, {b} + {c})"));
            } else {
                guard.push(format!("_js_doubles({x}, {i}, len({x}))"));
            }
        }
        for x in &plan.pass {
            let c = plan.offsets.get(x).copied().unwrap_or(0);
            let x = py_name(x, false, false);
            guard.push(format!("type({x}) is list"));
            guard.push(in_range(&x, c));
        }
        for x in &plan.filled {
            let x = py_name(x, false, false);
            guard.push(format!("type({x}) is list"));
            guard.push(format!("{b} <= len({x})"));
        }
        for x in plan
            .measured
            .iter()
            .filter(|x| !plan.plain.contains(*x) && !plan.filled.contains(*x))
        {
            guard.push(format!("type({}) is list", py_name(x, false, false)));
        }
        let carried: Vec<String> = if carry {
            plan.carried.clone()
        } else {
            Vec::new()
        };
        for v in plan.speculated.iter().chain(&carried) {
            guard.push(format!("_js_is_double({})", py_name(v, false, false)));
        }
        out.push(format!("{p}if {}:", guard.join(" and ")));
        // The loop starts at the value the init gave `i` (a Python `range` reads it once).
        let stride = if step == 1 {
            String::new()
        } else {
            format!(", {step}")
        };
        out.push(format!(
            "{}for {i} in range({i}, {b}{stride}):  # noqa: B020",
            pad(indent + 1)
        ));
        let saved = self.fast.replace(FastLoop {
            span: f.span.start,
            declared: plan.declared.clone(),
            var: plan.var.clone(),
            typed: plan.typed.iter().cloned().collect(),
            plain: plan.plain.iter().cloned().collect(),
            pass: plan.pass.iter().cloned().collect(),
            filled: plan.filled.iter().cloned().collect(),
            carried: carried.iter().cloned().collect(),
        });
        if let Some(outer) = saved.clone() {
            self.fast_outer.push(outer);
        }
        let depth = self.narrow.len();
        let mut narrowed = vec![plan.var.clone()];
        narrowed.extend(plan.speculated.iter().cloned());
        narrowed.extend(carried.iter().cloned());
        for name in &narrowed {
            if let Some(key) = self.var_key(name) {
                self.narrow.push((key, Fact::num()));
            }
        }
        // J90-P: each array whose `.length` the body reads is a list there (the guard checked it,
        // and the body cannot rebind it), so `.length` is `len(...)`.
        for name in &plan.measured {
            if let Some(key) = self.var_key(name) {
                self.narrow.push((key, Fact::list()));
            }
        }
        let failed = std::mem::replace(&mut self.fast_carry_failed, false);
        self.breaks.push(BreakTarget::Loop);
        self.body(&f.body, indent + 2, out);
        self.breaks.pop();
        // J90-P3: a nested copy that assigns a carried `let` a value not proven a number does not
        // flag it here, but the nested loop's general loop (lowered in this copy too) does.
        let ok = !std::mem::replace(&mut self.fast_carry_failed, failed);
        self.narrow.truncate(depth);
        if saved.is_some() {
            self.fast_outer.pop();
        }
        self.fast = saved;
        ok
    }

    /// J89-3: in the proven copy of a counted loop, `name` (assigned `value`) is a carried `let`:
    /// the copy holds only if `value` is a proven number.
    fn check_carried(&mut self, name: &str, value: &Py) {
        if self.fast.as_ref().is_some_and(|f| f.carried.contains(name))
            && !(value.is_num && value.is_double)
        {
            self.fast_carry_failed = true;
        }
    }

    /// J89-3: `fast_loop_plan`'s walk of a statement of the loop body; false for anything outside
    /// what a proven copy may hold.
    fn scan_stmt(&self, s: &Statement<'_>, sc: &mut LoopScan) -> bool {
        match s {
            Statement::BlockStatement(b) => b.body.iter().all(|s| self.scan_stmt(s, sc)),
            Statement::EmptyStatement(_) => true,
            Statement::BreakStatement(b) => b.label.is_none(),
            Statement::ReturnStatement(r) => r
                .argument
                .as_ref()
                .is_none_or(|e| self.scan_expr(e, sc, false)),
            // J90-P3: `throw new Error('...')`: it leaves the loop and runs no compiled code.
            Statement::ThrowStatement(t) => match strip(&t.argument) {
                Expression::NewExpression(n) => {
                    matches!(strip(&n.callee), Expression::Identifier(id) if id.name == "Error" && !self.is_local("Error"))
                        && n.arguments.iter().all(|a| {
                            matches!(
                                a.as_expression().map(strip),
                                Some(Expression::StringLiteral(_))
                            )
                        })
                }
                _ => false,
            },
            // J90-P3: a counted loop nested in the body (`for (let k = a; k < b; k += S)`): its
            // variable and every binding it declares are the body's, and its own reads by `k` are
            // reads by a local (`scan_expr`); it gets its own proven copy when it is lowered.
            Statement::ForStatement(f) => {
                let Some(ForStatementInit::VariableDeclaration(v)) = &f.init else {
                    return false;
                };
                if v.kind != VariableDeclarationKind::Let || v.declarations.len() != 1 {
                    return false;
                }
                let d = &v.declarations[0];
                let BindingPattern::BindingIdentifier(id) = &d.id else {
                    return false;
                };
                if id.name.as_str() == sc.var || f.test.is_none() {
                    return false;
                }
                sc.declared.insert(id.name.to_string());
                sc.assigned.insert(id.name.to_string());
                sc.loop_vars.insert(id.name.to_string());
                let init_ok = d.init.as_ref().is_some_and(|e| self.scan_expr(e, sc, true));
                let update_ok = match f.update.as_ref() {
                    Some(Expression::AssignmentExpression(a)) => {
                        matches!(&a.left, AssignmentTarget::AssignmentTargetIdentifier(x) if x.name == id.name)
                            && self.scan_assign(a, sc)
                    }
                    Some(Expression::UpdateExpression(u)) => {
                        matches!(&u.argument, SimpleAssignmentTarget::AssignmentTargetIdentifier(x) if x.name == id.name)
                    }
                    _ => false,
                };
                init_ok
                    && update_ok
                    && f.test
                        .as_ref()
                        .is_some_and(|t| self.scan_expr(t, sc, false))
                    && self.scan_stmt(&f.body, sc)
            }
            Statement::IfStatement(i) => {
                // J90-P3: a bare name tested is a sink (`_js_truthy` runs no code).
                sc.sink = matches!(strip(&i.test), Expression::Identifier(_));
                self.scan_expr(&i.test, sc, false)
                    && self.scan_stmt(&i.consequent, sc)
                    && i.alternate.as_ref().is_none_or(|a| self.scan_stmt(a, sc))
            }
            Statement::VariableDeclaration(v) => {
                matches!(
                    v.kind,
                    VariableDeclarationKind::Let | VariableDeclarationKind::Const
                ) && v.declarations.iter().all(|d| {
                    let BindingPattern::BindingIdentifier(id) = &d.id else {
                        return false;
                    };
                    if id.name.as_str() == sc.var {
                        return false;
                    }
                    sc.declared.insert(id.name.to_string());
                    // J90-P3: a `const` read from `x[i + c]`: a later operand use of it is an
                    // operand use of `x`'s element.
                    if v.kind == VariableDeclarationKind::Const
                        && let Some(Expression::ComputedMemberExpression(m)) =
                            d.init.as_ref().map(strip)
                        && let Expression::Identifier(object) = strip(&m.object)
                        && self.index_offset(&m.expression, &sc.var).is_some()
                    {
                        sc.from_read
                            .insert(id.name.to_string(), object.name.to_string());
                        sc.sink = true;
                    }
                    d.init.as_ref().is_none_or(|e| self.scan_expr(e, sc, false))
                })
            }
            Statement::ExpressionStatement(x) => match strip(&x.expression) {
                Expression::AssignmentExpression(a) => self.scan_assign(a, sc),
                Expression::UpdateExpression(u) => match &u.argument {
                    SimpleAssignmentTarget::AssignmentTargetIdentifier(id) => {
                        sc.assigned.insert(id.name.to_string());
                        true
                    }
                    _ => false,
                },
                Expression::CallExpression(c) => self.scan_call(c, sc),
                _ => false,
            },
            _ => false,
        }
    }

    fn scan_assign(&self, a: &AssignmentExpression<'_>, sc: &mut LoopScan) -> bool {
        let numeric = a.operator != AssignmentOperator::Assign;
        match &a.left {
            AssignmentTarget::AssignmentTargetIdentifier(id) => {
                if !matches!(
                    a.operator,
                    AssignmentOperator::Assign
                        | AssignmentOperator::Addition
                        | AssignmentOperator::Subtraction
                        | AssignmentOperator::Multiplication
                ) {
                    return false;
                }
                sc.assigned.insert(id.name.to_string());
                self.scan_expr(&a.right, sc, numeric)
            }
            AssignmentTarget::ComputedMemberExpression(m) => {
                let at_var = matches!(strip(&m.expression), Expression::Identifier(x) if x.name == sc.var.as_str());
                if a.operator != AssignmentOperator::Assign || !at_var {
                    return false;
                }
                if let Some(name) = self.typed_array(&m.object) {
                    sc.typed.insert(name);
                    return self.scan_expr(&a.right, sc, true);
                }
                // A fresh local array's element at `i`, in range: a plain store.
                let Expression::Identifier(object) = strip(&m.object) else {
                    return false;
                };
                let name = object.name.as_str();
                if !self.is_scoped(name)
                    || !self
                        .var_key(name)
                        .is_some_and(|k| self.fresh_arrays.contains(&k))
                {
                    return false;
                }
                sc.filled.insert(name.to_string());
                self.scan_expr(&a.right, sc, false)
            }
            _ => false,
        }
    }

    fn scan_call(&self, c: &CallExpression<'_>, sc: &mut LoopScan) -> bool {
        if c.optional {
            return false;
        }
        let args_ok = |this: &Self, sc: &mut LoopScan, numeric: bool| {
            c.arguments.iter().all(|a| match a.as_expression() {
                Some(e) => this.scan_expr(e, sc, numeric),
                None => false,
            })
        };
        match strip(&c.callee) {
            Expression::Identifier(id)
                if self.adapter_fns.contains(id.name.as_str())
                    && !self.is_scoped(id.name.as_str()) =>
            {
                args_ok(self, sc, false)
            }
            Expression::StaticMemberExpression(m) => {
                let Expression::Identifier(object) = strip(&m.object) else {
                    return false;
                };
                let name = object.name.as_str();
                if name == "Math" && !self.is_local("Math") {
                    let pure = [
                        "max", "min", "abs", "floor", "ceil", "trunc", "round", "sign", "sqrt",
                    ];
                    return pure.contains(&m.property.name.as_str()) && args_ok(self, sc, true);
                }
                if m.property.name == "push"
                    && c.arguments.len() == 1
                    && self.is_scoped(name)
                    && self
                        .var_key(name)
                        .is_some_and(|k| self.fresh_arrays.contains(&k))
                {
                    sc.pushed.insert(name.to_string());
                    // J90-P3: the pushed value is a sink.
                    return c.arguments[0].as_expression().is_some_and(|e| {
                        sc.sink = true;
                        self.scan_expr(e, sc, false)
                    });
                }
                false
            }
            _ => false,
        }
    }

    /// `numeric`: `e` is an operand of arithmetic or a comparison (or a value stored into a
    /// Float64Array), so a name there is checked a number before the loop.
    fn scan_expr(&self, e: &Expression<'_>, sc: &mut LoopScan, numeric: bool) -> bool {
        use BinaryOperator as Op;
        let sink = std::mem::replace(&mut sc.sink, false);
        match e {
            Expression::NumericLiteral(_)
            | Expression::BooleanLiteral(_)
            | Expression::NullLiteral(_)
            | Expression::StringLiteral(_) => true,
            Expression::Identifier(id) => {
                let name = id.name.as_str();
                if self.typed_array(e).is_some() {
                    return false;
                }
                if numeric {
                    sc.numeric.insert(name.to_string());
                }
                if !sink && let Some(array) = sc.from_read.get(name) {
                    sc.numeric_arrays.insert(array.clone());
                }
                true
            }
            // J90-P3: an array literal's elements, each a sink (stored as it is).
            Expression::ArrayExpression(a) => a.elements.iter().all(|el| match el {
                ArrayExpressionElement::SpreadElement(_) | ArrayExpressionElement::Elision(_) => {
                    false
                }
                other => other.as_expression().is_some_and(|x| {
                    sc.sink = true;
                    self.scan_expr(x, sc, false)
                }),
            }),
            Expression::ParenthesizedExpression(x) => {
                sc.sink = sink;
                self.scan_expr(&x.expression, sc, numeric)
            }
            Expression::TSNonNullExpression(x) => {
                sc.sink = sink;
                self.scan_expr(&x.expression, sc, numeric)
            }
            Expression::TSAsExpression(x) => {
                sc.sink = sink;
                self.scan_expr(&x.expression, sc, numeric)
            }
            Expression::TSSatisfiesExpression(x) => {
                sc.sink = sink;
                self.scan_expr(&x.expression, sc, numeric)
            }
            Expression::BinaryExpression(b) => {
                let numeric_op = matches!(
                    b.operator,
                    Op::Addition
                        | Op::Subtraction
                        | Op::Multiplication
                        | Op::Division
                        | Op::Remainder
                        | Op::LessThan
                        | Op::LessEqualThan
                        | Op::GreaterThan
                        | Op::GreaterEqualThan
                );
                let eq = matches!(b.operator, Op::StrictEquality | Op::StrictInequality);
                (numeric_op || eq)
                    && self.scan_expr(&b.left, sc, numeric_op)
                    && self.scan_expr(&b.right, sc, numeric_op)
            }
            Expression::LogicalExpression(l) => {
                self.scan_expr(&l.left, sc, false) && self.scan_expr(&l.right, sc, false)
            }
            Expression::UnaryExpression(u) => match u.operator {
                UnaryOperator::LogicalNot => self.scan_expr(&u.argument, sc, false),
                UnaryOperator::UnaryNegation => self.scan_expr(&u.argument, sc, true),
                _ => false,
            },
            Expression::ConditionalExpression(c) => {
                self.scan_expr(&c.test, sc, false)
                    && self.scan_expr(&c.consequent, sc, numeric)
                    && self.scan_expr(&c.alternate, sc, numeric)
            }
            Expression::ComputedMemberExpression(m) => {
                if m.optional {
                    return false;
                }
                let at_var = matches!(strip(&m.expression), Expression::Identifier(x) if x.name == sc.var.as_str());
                if let Some(name) = self.typed_array(&m.object) {
                    if at_var {
                        sc.typed.insert(name);
                        return true;
                    }
                    return self.scan_expr(&m.expression, sc, false);
                }
                let Expression::Identifier(object) = strip(&m.object) else {
                    return false;
                };
                let name = object.name.to_string();
                // J90-P3: `x[i + c]`, a constant offset past the loop variable.
                if let Some(c) = self.index_offset(&m.expression, &sc.var) {
                    let at = sc.offsets.entry(name.clone()).or_insert(0);
                    *at = (*at).max(c);
                    if !sink {
                        sc.numeric_arrays.insert(name.clone());
                    }
                    sc.plain.insert(name);
                    return true;
                }
                // J90-P3: `x[k]`, `k` a binding the body declares (a nested loop's variable): a
                // read the general lowering makes, of an array checked a list before the loop.
                let _ = at_var;
                match strip(&m.expression) {
                    Expression::Identifier(k) if sc.loop_vars.contains(k.name.as_str()) => {
                        sc.measured.insert(name);
                        self.scan_expr(&m.expression, sc, true)
                    }
                    _ => false,
                }
            }
            Expression::StaticMemberExpression(m) => {
                if m.optional || m.property.name != "length" {
                    return false;
                }
                if self.typed_array(&m.object).is_some() {
                    return true;
                }
                // J90-P: `.length` of a plain array named by a binding, checked a list before the
                // loop (`fast_copy`).
                let Expression::Identifier(object) = strip(&m.object) else {
                    return false;
                };
                sc.measured.insert(object.name.to_string());
                true
            }
            Expression::CallExpression(c) => self.scan_call(c, sc),
            _ => false,
        }
    }

    /// J87-3: `try { ... } catch (e?) { ... }`. Python's `except` sees every exception; only what a
    /// JS `catch` could see is caught (`_js_catch`: a JS Error, an adapter's OSError, the runtime's
    /// JS-worded TypeError), anything else (a subset refusal) propagates. The handler runs after
    /// the `try` statement, outside the `except`, so nothing it raises is chained to what was
    /// caught: a JS throw carries no implicit cause. `finally` is refused.
    fn try_stmt(&mut self, t: &TryStatement<'_>, indent: usize, out: &mut Vec<String>) {
        self.try_depth += 1;
        self.try_stmt_inner(t, indent, out);
        self.try_depth -= 1;
    }

    fn try_stmt_inner(&mut self, t: &TryStatement<'_>, indent: usize, out: &mut Vec<String>) {
        // J88-2: `finally` is Python's own: the try (and its catch) inside `try:`, the finalizer
        // under `finally:`. Both run it on a normal end, a return, a break and a throw, and a
        // `return` inside the finalizer replaces the completion in both.
        if let Some(finalizer) = &t.finalizer {
            let p = pad(indent);
            out.push(format!("{p}try:"));
            let start = out.len();
            if t.handler.is_some() {
                self.try_catch(t, indent + 1, out);
            } else {
                self.block(&t.block.body, indent + 1, out);
            }
            if out.len() == start {
                out.push(format!("{p}    pass"));
            }
            out.push(format!("{p}finally:"));
            let start = out.len();
            self.block(&finalizer.body, indent + 1, out);
            if out.len() == start {
                out.push(format!("{p}    pass"));
            }
            return;
        }
        self.try_catch(t, indent, out);
    }

    fn try_catch(&mut self, t: &TryStatement<'_>, indent: usize, out: &mut Vec<String>) {
        let p = pad(indent);
        let Some(handler) = &t.handler else {
            self.refuse(t.span, "try without catch");
            return;
        };
        let n = self.tmp;
        self.tmp += 1;
        let caught = format!("_js_caught{n}");
        let error = format!("_js_error{n}");
        out.push(format!("{p}{caught} = None"));
        out.push(format!("{p}try:"));
        let start = out.len();
        self.block(&t.block.body, indent + 1, out);
        if out.len() == start {
            out.push(format!("{p}    pass"));
        }
        out.push(format!("{p}except Exception as {error}:"));
        out.push(format!("{p}    {caught} = _js_catch({error})"));
        out.push(format!("{p}if {caught} is not None:"));
        let mut bound = false;
        if let Some(param) = &handler.param {
            match &param.pattern {
                BindingPattern::BindingIdentifier(id) => {
                    if self.is_local(id.name.as_str()) {
                        self.refuse(id.span, "catch binding that shadows a binding");
                    } else {
                        self.catch_params
                            .push((id.name.to_string(), caught.clone()));
                        bound = true;
                    }
                }
                other => {
                    self.refuse(other.span(), "destructuring catch binding");
                }
            }
        }
        let start = out.len();
        self.block(&handler.body.body, indent + 1, out);
        if out.len() == start {
            out.push(format!("{p}    pass"));
        }
        if bound {
            self.catch_params.pop();
        }
    }

    /// `const` / `let` declarations (a statement, or the init of a C-style `for`, J87-3).
    fn var_decl(&mut self, v: &VariableDeclaration<'_>, indent: usize, out: &mut Vec<String>) {
        let p = pad(indent);
        if v.kind == VariableDeclarationKind::Var {
            self.refuse(v.span, "var declaration");
        } else if !matches!(
            v.kind,
            VariableDeclarationKind::Let | VariableDeclarationKind::Const
        ) {
            self.refuse(v.span, "using declaration");
        }
        for d in &v.declarations {
            let id = match &d.id {
                BindingPattern::BindingIdentifier(id) => id,
                BindingPattern::ArrayPattern(a) => {
                    self.array_pattern_decl(a, d.init.as_ref(), d.span, indent, out);
                    continue;
                }
                BindingPattern::ObjectPattern(o) => {
                    self.object_pattern_decl(o, d.init.as_ref(), d.span, indent, out);
                    continue;
                }
                _ => {
                    self.refuse(d.span, "destructuring declaration");
                    continue;
                }
            };
            let name = py_name(id.name.as_str(), false, false);
            self.declare_annotation(id.name.as_str(), d.type_annotation.as_deref());
            // J103-U5: an unannotated binding is declared what its initializer declares.
            if d.type_annotation.is_none()
                && let Some(init) = &d.init
            {
                let decl = self.decl_of(init);
                self.declare_decl(id.name.as_str(), decl);
            }
            // J103-CX: a binding annotated Promise-callable may be bound to one.
            if self.async_locals.contains(id.name.as_str())
                && let Some(init) = &d.init
            {
                self.allow_async_read(init);
            }
            if v.kind == VariableDeclarationKind::Const
                && let Some(key) = self.var_key(id.name.as_str())
            {
                self.consts.insert(key);
            }
            // J89-3: `const t = new Float64Array(n)`: a list of floats (SUBSET.md, *Typed arrays*).
            if let Some(Expression::NewExpression(n)) = d.init.as_ref().map(strip)
                && matches!(strip(&n.callee), Expression::Identifier(c) if c.name == "Float64Array")
                && !self.is_local("Float64Array")
            {
                if v.kind != VariableDeclarationKind::Const {
                    self.refuse(d.span, "a Float64Array bound by anything but a const");
                    continue;
                }
                let length = match n.arguments.as_slice() {
                    [arg] => match arg.as_expression() {
                        Some(e) => self.expr(e),
                        None => {
                            self.refuse(n.span, "new Float64Array of a spread");
                            continue;
                        }
                    },
                    _ => {
                        self.refuse(n.span, "argument count for new Float64Array");
                        continue;
                    }
                };
                if let Some(key) = self.var_key(id.name.as_str()) {
                    self.typed_arrays.insert(key);
                }
                self.bind_decl(id.name.as_str(), Fact::default());
                out.push(format!("{p}{name} = _js_f64_new({})", length.code));
                continue;
            }
            // J89-3: a `const` of an array literal or of `.slice(...)`'s answer holds an array (or,
            // from `.slice`, a string) that no parameter can alias.
            let fresh = match d.init.as_ref().map(strip) {
                Some(Expression::ArrayExpression(_)) => true,
                Some(Expression::CallExpression(c)) => {
                    matches!(strip(&c.callee), Expression::StaticMemberExpression(m) if m.property.name == "slice")
                }
                _ => false,
            };
            if fresh
                && v.kind == VariableDeclarationKind::Const
                && let Some(key) = self.var_key(id.name.as_str())
            {
                self.fresh_arrays.insert(key);
            }
            // J103-UM2: a kept function's `const p = <promise>`: the promise held (an eager
            // task), observed later in its block.
            if v.kind == VariableDeclarationKind::Const
                && self.in_kept()
                && let Some(init) = &d.init
                && self.is_promise_expr(init)
            {
                self.note_concurrent();
                self.promise_slots.insert(strip(init).span());
                let value = self.expr(init);
                self.bind_decl(id.name.as_str(), Fact::default());
                out.push(format!("{p}{name} = {}", value.code));
                // J103-UX (F3): held in its block's live list until it is observed.
                if let Some(list) = self.live_lists.last().cloned() {
                    out.push(format!("{p}{list}.append({name})"));
                    self.live_of.insert(id.name.to_string(), list);
                }
                self.promise_locals.insert(id.name.to_string());
                self.unconsumed.push((id.name.to_string(), indent, d.span));
                continue;
            }
            // J86: `const f = (...) => ...` inside a function is a nested `def` (a closure).
            if let (Some(Expression::ArrowFunctionExpression(a)), VariableDeclarationKind::Const) =
                (&d.init, v.kind)
            {
                // J103-UM2: in a kept function, an async arrow is an `async def` its calls start.
                if a.r#async && self.in_kept() {
                    self.note_concurrent();
                    self.kept_locals.insert(id.name.to_string());
                } else if a.r#async && self.registers {
                    // J103-UM3: held for a host callback: an `async def` whose reads are policed.
                    self.kept_locals.insert(id.name.to_string());
                    self.host_arrows.insert(id.name.to_string());
                    self.host_async = true;
                    self.note_host_concurrent(None);
                }
                // J91-3 (#341): the nested function's scope is `a.span.start` (`nested_def`).
                if let Some(key) = self.var_key(id.name.as_str()) {
                    self.observed.closures.insert(a.span.start, key);
                }
                self.bind(id.name.as_str(), Fact::default());
                self.nested_def(&name, a, indent, out);
                continue;
            }
            let (value, fact) = match &d.init {
                Some(init) => {
                    let value = self.expr(init);
                    let fact = value.fact();
                    (value.code, fact)
                }
                None => ("_JS_UNDEFINED".to_string(), Fact::default()),
            };
            // J87: a `const` none of whose reads can let its value escape keeps the
            // contents of a fresh array it was bound to (`peek`).
            let held = v.kind == VariableDeclarationKind::Const
                && self
                    .var_key(id.name.as_str())
                    .is_some_and(|key| !self.assume.escaped_locals.contains(&key));
            // J91-3 (#341): a `const` bound to an `own` list, Map or Set, every read of which is a
            // sealed use (`Seal`), keeps what the value holds (`elem`): every change to it is a
            // `push` / `set` / `add` the compiler meets into the binding (`fill`).
            let sealed = v.kind == VariableDeclarationKind::Const
                && fact.own
                && !fact.top
                && self
                    .var_key(id.name.as_str())
                    .is_some_and(|key| !self.assume.unsealed.contains(&key));
            // J103-U3: what an alias `const y = x` of a proven `dict` keeps (below).
            let alias = fact.shallow();
            if held && let Some(key) = self.var_key(id.name.as_str()) {
                self.observed.declared.insert(key.clone());
                self.observed.observe(key, fact);
            } else if sealed && let Some(key) = self.var_key(id.name.as_str()) {
                self.observed.declared.insert(key.clone());
                self.observed.observe(key, sealed_fact(&fact));
            } else {
                self.bind_decl(id.name.as_str(), fact);
            }
            out.push(format!("{p}{name} = {value}"));
            self.hoist_line(id.name.as_str(), indent, out);
            // J103-U3: `const y = x`, `x` read as a proven `dict` here (in the copy `split_dict`
            // lowers under `x: dict`), `y` a `const` nothing assigns: `y` is that `dict` for the
            // rest of the block. (Its binding's own fact is met with the other copy's.)
            if v.kind == VariableDeclarationKind::Const
                && alias.dict_
                && !alias.top
                && matches!(d.init.as_ref().map(strip), Some(Expression::Identifier(_)))
                && let Some(key) = self.var_key(id.name.as_str())
                && self.narrowable_key(&key)
            {
                self.narrow.push((key, alias));
                if let Some(Expression::Identifier(src)) = d.init.as_ref().map(strip)
                    && self
                        .dict_split_names
                        .contains(&py_name(src.name.as_str(), false, false))
                {
                    self.dict_split_names.push(name.clone());
                }
            }
        }
    }

    fn assignment(&mut self, a: &AssignmentExpression<'_>, indent: usize, out: &mut Vec<String>) {
        let p = pad(indent);
        // J86: `a = b = v` (identifiers only): one value, every target bound to it.
        if a.operator == AssignmentOperator::Assign
            && let Expression::AssignmentExpression(_) = &a.right
        {
            let mut targets = Vec::new();
            let mut current = a;
            loop {
                let AssignmentTarget::AssignmentTargetIdentifier(id) = &current.left else {
                    self.refuse(current.span, "chained assignment to anything but a local");
                    return;
                };
                targets.push(id);
                match &current.right {
                    Expression::AssignmentExpression(next)
                        if next.operator == AssignmentOperator::Assign =>
                    {
                        current = next;
                    }
                    Expression::AssignmentExpression(next) => {
                        self.refuse(next.span, "compound assignment inside an expression");
                        return;
                    }
                    _ => break,
                }
            }
            let value = self.expr(&current.right);
            let mut names = Vec::new();
            for id in targets {
                names.push(self.local_target(id.name.as_str(), id.span).code);
                self.check_carried(id.name.as_str(), &value);
                self.bind(id.name.as_str(), value.fact());
            }
            out.push(format!("{p}{} = {}", names.join(" = "), value.code));
            return;
        }
        // J103-CX: a binding or member annotated Promise-callable may be assigned one.
        let declared = match &a.left {
            AssignmentTarget::AssignmentTargetIdentifier(id) => {
                self.async_locals.contains(id.name.as_str())
            }
            AssignmentTarget::StaticMemberExpression(m) => {
                self.ctx.async_members.contains(m.property.name.as_str())
            }
            _ => false,
        };
        if declared && a.operator == AssignmentOperator::Assign {
            self.allow_async_read(&a.right);
            // J103-UM3: a kept body's Promise-callable binding stored in a member.
            if self.in_kept() && matches!(&a.left, AssignmentTarget::StaticMemberExpression(_)) {
                self.mark_names(&a.right, false);
            }
        }
        let op = match a.operator {
            AssignmentOperator::Assign => None,
            AssignmentOperator::Addition => Some(BinaryOperator::Addition),
            AssignmentOperator::Subtraction => Some(BinaryOperator::Subtraction),
            AssignmentOperator::Multiplication => Some(BinaryOperator::Multiplication),
            _ => {
                self.refuse(a.span, "compound assignment operator");
                return;
            }
        };
        match &a.left {
            AssignmentTarget::AssignmentTargetIdentifier(id) => {
                let target = self.local_target(id.name.as_str(), id.span);
                if op == Some(BinaryOperator::Addition) {
                    let one = self.is_code_point(&a.right);
                    let right = self.expr(&a.right);
                    let value = arith(BinaryOperator::Addition, target.clone(), right.clone());
                    self.check_carried(id.name.as_str(), &value);
                    self.bind(id.name.as_str(), value.fact());
                    out.extend(str_append(&p, &target, &right, &value, one));
                    return;
                }
                let value = self.assigned_value(op, target.clone(), &a.right);
                self.check_carried(id.name.as_str(), &value);
                self.bind(id.name.as_str(), value.fact());
                out.push(format!("{p}{} = {}", target.code, value.code));
            }
            AssignmentTarget::StaticMemberExpression(m)
                if matches!(strip(&m.object), Expression::ThisExpression(_)) =>
            {
                let target = self.this_member(m.property.name.as_str(), m.span);
                let value = self.assigned_value(op, target.clone(), &a.right);
                // J103-UX (review F2): in a `[[python_args]]` class's own constructor, a Python
                // subclass's `name` (set before `super().__init__`, a class attribute, a property)
                // is its own, as on the v0.40 `Exception` base.
                if op.is_none()
                    && self.python_args_ctor
                    && self.ctor.is_some_and(|(depth, _)| depth == self.rets.len())
                    && let Some(attr) = target.code.strip_prefix("self.")
                    && attr
                        .chars()
                        .all(|ch| ch.is_ascii_alphanumeric() || ch == '_')
                {
                    out.push(format!(
                        "{p}_js_init_own(self, {}, {})",
                        py_str(attr),
                        value.code
                    ));
                    return;
                }
                out.push(format!("{p}{} = {}", target.code, value.code));
            }
            // J89-4a: `re.lastIndex = n` (a `g` regex's position): the subset models no
            // `lastIndex` (`.test` / `.exec` on a `g` regex raise at run time), so the write that
            // would set one is refused where it is written.
            AssignmentTarget::StaticMemberExpression(m) if m.property.name == "lastIndex" => {
                self.refuse(a.span, "assignment to lastIndex");
            }
            AssignmentTarget::StaticMemberExpression(m) => {
                if op.is_some() {
                    // J88-2: `o.k op= v` on a local object: read, combine, put back.
                    if !matches!(strip(&m.object), Expression::Identifier(id) if self.is_scoped(id.name.as_str()))
                    {
                        self.refuse(
                            a.span,
                            "compound assignment to a property of anything but a local",
                        );
                        return;
                    }
                    let object = self.expr(&m.object);
                    let key = py_str(m.property.name.as_str());
                    let current = Py::atom(format!("_js_get({}, {key})", object.code));
                    let value = self.assigned_value(op, current, &a.right);
                    out.push(format!(
                        "{p}_js_put({}, {key}, {})",
                        object.code, value.code
                    ));
                    return;
                }
                let object = self.expr(&m.object);
                let value = self.expr(&a.right);
                out.push(format!(
                    "{p}_js_put({}, {}, {})",
                    object.code,
                    py_str(m.property.name.as_str()),
                    value.code
                ));
            }
            AssignmentTarget::ComputedMemberExpression(m)
                if self.typed_array(&m.object).is_some() =>
            {
                // J89-3: a Float64Array element stores ToNumber of the value, as a float, and only
                // at a valid index (`_js_ta_put`); in the proven copy of a counted loop, at the loop
                // variable, the store itself.
                let name = self.typed_array(&m.object).unwrap();
                let py = py_name(&name, false, false);
                if op.is_some() {
                    self.refuse(a.span, "compound assignment to a Float64Array element");
                    return;
                }
                if self.is_fast_index(&m.expression)
                    && self.fast.as_ref().is_some_and(|f| f.typed.contains(&name))
                {
                    let var = py_name(&self.fast.as_ref().unwrap().var, false, false);
                    let value = self.expr(&a.right);
                    if value.is_f64 && !value.top {
                        out.push(format!("{p}{py}[{var}] = {}", value.code));
                    } else if value.is_num && value.is_double && !value.top {
                        out.push(format!("{p}{py}[{var}] = float({})", value.code));
                    } else {
                        self.tmp += 1;
                        let t = format!("_js_t{}", self.tmp);
                        out.push(format!("{p}{t} = {}", value.code));
                        out.push(format!(
                            "{p}{py}[{var}] = {t} if type({t}) is float else _js_to_f64({t})"
                        ));
                    }
                    return;
                }
                let key = self.expr(&m.expression);
                let value = self.expr(&a.right);
                out.push(format!("{p}_js_ta_put({py}, {}, {})", key.code, value.code));
            }
            AssignmentTarget::ComputedMemberExpression(m) => {
                if op.is_some() {
                    // J88-2: `o[k] op= v` with a local object and a local or literal key.
                    let local = |e: &Expression<'_>, this: &Self| matches!(strip(e), Expression::Identifier(id) if this.is_scoped(id.name.as_str()));
                    let simple_key = local(&m.expression, self)
                        || matches!(
                            strip(&m.expression),
                            Expression::StringLiteral(_) | Expression::NumericLiteral(_)
                        );
                    if !local(&m.object, self) || !simple_key {
                        self.refuse(
                            a.span,
                            "compound assignment to a property of anything but a local",
                        );
                        return;
                    }
                    let object = self.expr(&m.object);
                    let key = self.expr(&m.expression);
                    let current = Py::atom(format!("_js_get({}, {})", object.code, key.code));
                    let value = self.assigned_value(op, current, &a.right);
                    out.push(format!(
                        "{p}_js_put({}, {}, {})",
                        object.code, key.code, value.code
                    ));
                    return;
                }
                // J89-3: in the proven copy of a counted loop, a fresh array its guard checked long
                // enough, at the loop variable: the store itself.
                if self.is_fast_index(&m.expression)
                    && let Expression::Identifier(id) = strip(&m.object)
                    && self
                        .fast
                        .as_ref()
                        .is_some_and(|f| f.filled.contains(id.name.as_str()))
                {
                    let py = py_name(id.name.as_str(), false, false);
                    let var = py_name(&self.fast.as_ref().unwrap().var, false, false);
                    let value = self.expr(&a.right);
                    out.push(format!("{p}{py}[{var}] = {}", value.code));
                    return;
                }
                let since = self.fact_seq;
                let object = self.expr(&m.object);
                let key = self.expr(&m.expression);
                let value = self.expr(&a.right);
                let code = format!("_js_put({}, {}, {})", object.code, key.code, value.code);
                match self.hot_stmt(&code, &p, since) {
                    Some(lines) => out.extend(lines),
                    None => out.push(format!("{p}{code}")),
                }
            }
            AssignmentTarget::ArrayAssignmentTarget(t) if op.is_none() => {
                self.array_assignment(t, &a.right, indent, out);
            }
            other => {
                self.refuse(other.span(), "assignment target");
            }
        }
    }

    fn for_of(&mut self, f: &ForOfStatement<'_>, indent: usize, out: &mut Vec<String>) {
        let p = pad(indent);
        if f.r#await {
            let depth = self.rets.len();
            if matches!(self.async_fn, Some((AsyncMode::Kept, at, _, _)) if at == depth) {
                self.for_await(f, indent, out);
            } else {
                let construct = self.keep_hint("for await");
                self.refuse(f.span, construct);
            }
            return;
        }
        let ForStatementLeft::VariableDeclaration(v) = &f.left else {
            self.refuse(f.left.span(), "for-of over an existing binding");
            return;
        };
        if v.kind == VariableDeclarationKind::Var || v.declarations.len() != 1 {
            self.refuse(v.span, "for-of declaration");
            return;
        }
        // J87: a frozen module array is read here without escaping: each element is destructured
        // at once, so nothing can hold (and mutate) it.
        let frozen = match (strip_parens(&f.right), &v.declarations[0].id) {
            (Expression::Identifier(id), BindingPattern::ArrayPattern(_))
                if self.frozen.contains(id.name.as_str()) && !self.is_scoped(id.name.as_str()) =>
            {
                Some(id)
            }
            _ => None,
        };
        let right = match frozen {
            Some(id) => self.global_read(id.name.as_str(), id.span, false),
            None => {
                self.generator_call_ok = matches!(strip(&f.right), Expression::CallExpression(_));
                // J91-3 (#341): a for-of reads its iterable in place (`Seal::Use`).
                self.seal_next(&f.right, Seal::Use);
                let value = self.expr(&f.right);
                self.generator_call_ok = false;
                value
            }
        };
        // J87: what each element is: a string iterates by code point (each a `str`).
        let element = if right.top {
            Fact::top()
        } else if right.is_str {
            Fact::str_()
        } else {
            right.elem.as_deref().cloned().unwrap_or_default()
        };
        // J91-3 (#341): a for-of `const` is never reassigned in the body, so a guard may narrow
        // it there, as any `const` (`narrowable`); each pass binds it anew before the body runs.
        if v.kind == VariableDeclarationKind::Const {
            let mut names = Vec::new();
            match &v.declarations[0].id {
                BindingPattern::BindingIdentifier(id) => names.push(id.name.to_string()),
                BindingPattern::ArrayPattern(a) => {
                    for item in a.elements.iter().flatten() {
                        if let BindingPattern::BindingIdentifier(id) = item {
                            names.push(id.name.to_string());
                        }
                    }
                }
                _ => {}
            }
            for name in names {
                if let Some(key) = self.var_key(&name) {
                    self.consts.insert(key);
                }
            }
        }
        match &v.declarations[0].id {
            BindingPattern::BindingIdentifier(id) => {
                let name = py_name(id.name.as_str(), false, false);
                self.bind(id.name.as_str(), element.clone());
                // J94-3P: each element of a proven `str` is one code point (a `str` of length 1).
                if right.is_str
                    && !right.top
                    && v.kind == VariableDeclarationKind::Const
                    && let Some(key) = self.var_key(id.name.as_str())
                {
                    self.code_points.insert(key);
                }
                out.push(format!("{p}for {name} in {}:", right.code));
            }
            BindingPattern::ArrayPattern(a) => {
                let mut names = Vec::new();
                for element in &a.elements {
                    match element {
                        Some(BindingPattern::BindingIdentifier(id)) => {
                            names.push(py_name(id.name.as_str(), false, false))
                        }
                        // J89-4a: a hole (`[, p]`) binds nothing (each named element is read by
                        // its index, as before).
                        None => names.push("_js_hole".to_string()),
                        _ => {
                            self.refuse(a.span, "destructuring pattern");
                            return;
                        }
                    }
                }
                if a.rest.is_some() {
                    self.refuse(a.span, "destructuring rest element");
                    return;
                }
                let exact = element
                    .tuple
                    .as_ref()
                    .filter(|tuple| tuple.len() == names.len());
                for (i, item) in a.elements.iter().enumerate() {
                    if let Some(BindingPattern::BindingIdentifier(id)) = item {
                        let fact = if element.top {
                            Fact::top()
                        } else {
                            exact
                                .and_then(|tuple| tuple.get(i).cloned())
                                .unwrap_or_default()
                        };
                        self.bind(id.name.as_str(), fact);
                    }
                }
                if names.len() == 2 && is_entries_call(&f.right) {
                    // `.entries()` yields `[index, item]` pairs, so a plain unpack is exact.
                    out.push(format!(
                        "{p}for {}, {} in {}:",
                        names[0], names[1], right.code
                    ));
                } else if exact.is_some() && !right.is_map {
                    // J87: every element is a fresh array of exactly this many items. (J91-3: a
                    // Map's entries are, but `_js_rows` walks a Map without making them.)
                    out.push(format!("{p}for {} in {}:", names.join(", "), right.code));
                } else if right.is_list && !right.top {
                    // J91-2 (#341): a proven list, iterated by Python's own list iterator (as
                    // `_js_rows` iterates it), each item unpacked in the loop: a list of exactly
                    // the pattern's length is its items (what `_js_rows` yields for it), anything
                    // else is `_js_row`, `_js_rows`' answer for that one item. No generator.
                    let wanted: Vec<String> = names
                        .iter()
                        .enumerate()
                        .filter(|(_, name)| *name != "_js_hole")
                        .map(|(i, _)| i.to_string())
                        .collect();
                    self.hot_tmp += 1;
                    let item = format!("_js_r{}", self.hot_tmp);
                    out.push(format!("{p}for {item} in {}:", right.code));
                    out.push(format!(
                        "{p}    {}{} = {item} if type({item}) is list and len({item}) == {} else _js_row({item}, {}, ({}{}))",
                        names.join(", "),
                        if names.len() == 1 { "," } else { "" },
                        names.len(),
                        names.len(),
                        wanted.join(", "),
                        if wanted.len() == 1 { "," } else { "" }
                    ));
                } else {
                    // J90-P: each item through `_js_rows`, which slices a list long enough at
                    // once and reads anything else as the general lowering did (`_js_get` of
                    // each named index, in order).
                    let wanted: Vec<String> = names
                        .iter()
                        .enumerate()
                        .filter(|(_, name)| *name != "_js_hole")
                        .map(|(i, _)| i.to_string())
                        .collect();
                    out.push(format!(
                        "{p}for {}{} in _js_rows({}, {}, ({}{})):",
                        names.join(", "),
                        if names.len() == 1 { "," } else { "" },
                        right.code,
                        names.len(),
                        wanted.join(", "),
                        if wanted.len() == 1 { "," } else { "" }
                    ));
                }
            }
            other => {
                self.refuse(other.span(), "destructuring pattern");
                return;
            }
        }
        self.breaks.push(BreakTarget::Loop);
        self.body(&f.body, indent + 1, out);
        self.breaks.pop();
    }

    /// J103-UM2: `for await (const x of it)` in a kept function: `_JsForAwait` over an array
    /// literal (its members observed) or a call's answer (a list, or an async iterator), each step
    /// awaited as JS awaits it, and an iterator left early (break, return, a throw in the body)
    /// closed by the `async with` it is entered by (`__aexit__`: no `await` in an `except` or a
    /// `finally`, which mypyc 2.4.1 compiles losing the exception being handled).
    fn for_await(&mut self, f: &ForOfStatement<'_>, indent: usize, out: &mut Vec<String>) {
        let p = pad(indent);
        self.note_concurrent();
        let ForStatementLeft::VariableDeclaration(v) = &f.left else {
            self.refuse(f.left.span(), "for await over anything but a const name");
            return;
        };
        let id = match (v.kind, v.declarations.as_slice()) {
            (VariableDeclarationKind::Const, [d]) => match &d.id {
                BindingPattern::BindingIdentifier(id) => id,
                _ => {
                    self.refuse(v.span, "for await over anything but a const name");
                    return;
                }
            },
            _ => {
                self.refuse(v.span, "for await over anything but a const name");
                return;
            }
        };
        // The call's name as V8 prints it in its TypeError (`f(...)`), None for an array literal.
        let call = match strip(&f.right) {
            Expression::ArrayExpression(array) => {
                for element in &array.elements {
                    if let Some(e) = element.as_expression() {
                        self.promise_slots.insert(strip(e).span());
                    }
                }
                "None".to_string()
            }
            Expression::CallExpression(c) => {
                py_str(&format!("{}(...)", self.text(c.callee.span())))
            }
            other => {
                self.refuse(
                    other.span(),
                    "for await over anything but an array literal or a call",
                );
                return;
            }
        };
        let right = self.expr(&f.right);
        self.unobserved_before(f.span);
        let n = self.tmp;
        self.tmp += 1;
        let it = format!("_js_l{n}");
        let name = py_name(id.name.as_str(), false, false);
        self.bind(id.name.as_str(), Fact::default());
        if let Some(key) = self.var_key(id.name.as_str()) {
            self.consts.insert(key);
        }
        out.push(format!(
            "{p}async with _JsForAwait({}, {call}) as {it}:",
            right.code
        ));
        out.push(format!("{p}    while True:"));
        out.push(format!("{p}        {name} = await {it}.next()"));
        out.push(format!("{p}        if {name} is _JS_DONE:"));
        out.push(format!("{p}            break"));
        self.breaks.push(BreakTarget::Loop);
        self.body(&f.body, indent + 2, out);
        self.breaks.pop();
    }

    /// An expression in a condition slot: a Python bool, through `_js_truthy` unless it already is.
    fn condition(&mut self, e: &Expression<'_>) -> String {
        self.allow_async_read(e);
        let value = self.peek(e);
        truthy(value).code
    }

    // ---------------------------------------------------------------- expressions

    fn expr(&mut self, e: &Expression<'_>) -> Py {
        // J103-U4: `this.x`, `this.m()`, `this[k]` in the arguments of a constructor's `super(...)`.
        if self.before_super
            && let Some(span) = this_root(e)
        {
            return self.refuse(span, "this before super(...)");
        }
        let since = self.fact_seq;
        let value = self.expr_inner(e);
        self.hot(value, since)
    }

    /// J90-P6: guarded inline expansion of a hot helper call (RULES.md, *J90-P6 rules*). Inside a
    /// loop body, `_js_m_get(m, k)`, `_js_strict_eq(a, b)` and `_js_add(a, b)` are rewritten to a
    /// conditional expression whose fast arm is the helper's own first branch under an exact-type
    /// guard at least as strict, and whose slow arm is the unchanged helper call. Operands are
    /// evaluated once each, in their original order: every operand but the first must be a name
    /// or a literal (read again in the slow arm, with no code run in between); the first, if it is
    /// anything else, is bound by `:=` in the guard's first test, which always runs. Where `:=`
    /// cannot stand (a comprehension's iterable, a lambda), the first operand must be simple too.
    fn hot(&mut self, value: Py, since: u64) -> Py {
        // Measured (docs/porting.md, *Guarded inline expansion*): a comprehension element and the
        // other helpers (`_js_get`, `_js_num`, `_js_coalesce_value`, `_js_list_at`) moved no
        // path by more than the run's spread and cost the wheel 1.5x its size budget.
        if self.scopes.is_empty() || self.hot_comp > 0 || !self.breaks.contains(&BreakTarget::Loop)
        {
            return value;
        }
        let walrus = self.no_walrus == 0 && self.in_callback == 0;
        let (negate, call) = match value.code.strip_prefix("not ") {
            Some(rest) => (true, rest),
            None => (false, value.code.as_str()),
        };
        let Some((helper, args)) = split_call(call) else {
            return value;
        };
        let arity = match helper {
            "_js_m_get" | "_js_strict_eq" | "_js_add" => 2,
            // J90-PF: `m.has(k)`, a proven list read by an index, `xs.push(x)` of one item.
            "_js_m_has" | "_js_list_at" | "_js_m_push" => 2,
            _ => return value,
        };
        if args.len() != arity || (negate && helper != "_js_strict_eq") {
            return value;
        }
        if args[1..].iter().any(|a| !simple_operand(a)) {
            return value;
        }
        // A literal operand must be of the fast arm's own type (a literal of another type could
        // never take it), and the first is never a literal: the guard tests no literal's type.
        let literal = |a: &str| simple_operand(a) && !is_name(a);
        let second = &args[1];
        // J90-PF: an index literal is a non-negative int under 16 digits (its own type and range).
        let index_literal = |a: &str| is_int_literal(a) && !a.starts_with('-') && a.len() < 16;
        let literal_ok = match helper {
            "_js_m_get" | "_js_m_has" => {
                !literal(second) || is_str_literal(second) || index_literal(second)
            }
            "_js_strict_eq" => !literal(second),
            "_js_list_at" => !literal(second) || index_literal(second),
            "_js_m_push" => true,
            _ => {
                !literal(second)
                    || (is_int_literal(second) && second.trim_start_matches('-').len() < 16)
            }
        };
        let first = args[0].clone();
        if literal(&first) || !literal_ok {
            return value;
        }
        // J90-PF: `_js_list_at`'s guard tests no receiver, and `xs.append(x) or len(xs)` reads
        // the receiver again after the item: each must be a name.
        if matches!(helper, "_js_list_at" | "_js_m_push") && !is_name(&first) {
            return value;
        }
        // `type(t := x)`: an assignment expression may stand alone as a call's argument.
        let (bind, name) = if simple_operand(&first) {
            (first.clone(), first.clone())
        } else if walrus {
            self.hot_tmp += 1;
            let t = format!("_js_h{}", self.hot_tmp);
            (format!("{t} := {first}"), t)
        } else {
            return value;
        };
        // An addend the fast arm accepts lies within half the safe range (`_JS_SAFE_MAX / 2`), so
        // the exact sum of two is itself a double's exact int and `_js_num` would return it as is.
        const HALF: &str = "4503599627370496";
        // J90-PF: the ints a double holds exactly (`_JS_SAFE_MIN` / `_JS_SAFE_MAX`): each is its own
        // `_js_key` and compares by value under `===`.
        const SAFE: &str = "9007199254740992";
        let a = &name;
        // J91-1 (#341): what the operands' own reads proved (`proven`: names only, so never the
        // `:=`-bound first operand). A test the fact already answers is left out of the guard;
        // a guard with no test left is the fast arm alone.
        let fa = self.proven(&first, since);
        let fb = self.proven(&args[1], since);
        // A guard whose every test is proven: the fast arm. Else `(fast if <tests> else slow)`.
        let guarded = |fast: String, tests: Vec<String>, slow: String| -> String {
            if tests.is_empty() {
                format!("({fast})")
            } else {
                format!("({fast} if {} else {slow})", tests.join(" and "))
            }
        };
        let code = match helper {
            "_js_m_get" | "_js_m_has" => {
                let k = &args[1];
                // J90-PF: a key that is its own `_js_key`: a string, or a safe int (was: strings).
                // J91-1: or a key proven one (a `str`, a safe int).
                let key_test = if is_str_literal(k) || index_literal(k) || fb.str_ || fb.int_ {
                    None
                } else {
                    Some(format!(
                        "(type({k}) is str or type({k}) is int and -{SAFE} <= {k} <= {SAFE})"
                    ))
                };
                // J91-2 (#341): the receiver test stays even for a proven Map: it is what mypyc
                // narrows the receiver by, to read `_entries` from its struct (without it, a
                // generic attribute lookup); a proven Map only drops `has`'s Set arm.
                let map_test = Some(format!("type({bind}) is _JsMap"));
                let tests: Vec<String> = map_test.into_iter().chain(key_test.clone()).collect();
                if helper == "_js_m_get" {
                    guarded(
                        format!("{a}._entries.get({k}, _JS_UNDEFINED)"),
                        tests,
                        format!("_js_m_get({a}, {k})"),
                    )
                } else if fa.map {
                    // J91-1: a proven Map is never a Set, so its arm alone.
                    guarded(
                        format!("{k} in {a}._entries"),
                        tests,
                        format!("_js_m_has({a}, {k})"),
                    )
                } else {
                    // `has` of a Set too: its items are keyed by the same `_js_key` tags.
                    let key_test = key_test.map_or(String::new(), |t| format!(" and {t}"));
                    format!(
                        "({k} in {a}._entries if type({bind}) is _JsMap{key_test} else {k} in {a}._items if type({a}) is _JsSet{key_test} else _js_m_has({a}, {k}))"
                    )
                }
            }
            "_js_strict_eq" => {
                let b = &args[1];
                let (op, not) = if negate { ("!=", "not ") } else { ("==", "") };
                if fa.num || fb.num {
                    // J91-1: one side is a proven number, so the two are never two `str`s: only
                    // the int arm is left, less the tests a side proven a safe int answers.
                    let mut tests = Vec::new();
                    // J91-2 (#341): a side proven a safe int keeps `type(x) is int` (mypyc narrows
                    // it by that test) and drops only its range test.
                    for (x, f) in [(a, &fa), (b, &fb)] {
                        let x_bind = if x == a { &bind } else { x };
                        tests.push(format!("type({x_bind}) is int"));
                        if !f.int_ {
                            tests.push(format!("-{SAFE} <= {x} <= {SAFE}"));
                        }
                    }
                    // The `:=` binding of the first operand must stay the guard's first test.
                    if bind != *a && fa.int_ {
                        return value;
                    }
                    guarded(
                        format!("{a} {op} {b}"),
                        tests,
                        format!("{not}_js_strict_eq({a}, {b})"),
                    )
                } else {
                    // J90-PF: and two safe ints (the helper's second branch), compared by value.
                    format!(
                        "({a} {op} {b} if type({bind}) is type({b}) is str or type({a}) is type({b}) is int and -{SAFE} <= {a} <= {SAFE} and -{SAFE} <= {b} <= {SAFE} else {not}_js_strict_eq({a}, {b}))"
                    )
                }
            }
            "_js_list_at" => {
                // J90-PF: a proven list read at an int index inside it: the element (the helper's
                // own first branch). J91-1: less the tests an index proven an int (or an index)
                // answers.
                let i = &args[1];
                let i_test = if index_literal(i) {
                    format!("{i} < len({a})")
                } else if fb.idx {
                    // J91-2: `type(i) is int` stays, the test mypyc narrows `i` by.
                    format!("type({i}) is int and {i} < len({a})")
                } else {
                    // J91-2: a safe int that is not an index keeps every test (mypyc's narrowing).
                    format!("type({i}) is int and 0 <= {i} < len({a})")
                };
                format!("({a}[{i}] if {i_test} else _js_list_at({a}, {i}))")
            }
            "_js_m_push" => {
                // J90-PF: a list's push of one item is its append, and answers the new length
                // (the helper's own first branch). The item is a name or a literal, so reading the
                // receiver again for its length reads the same list.
                let x = &args[1];
                // J91-2 (#341): `type(a) is list` stays even for a proven list, the test mypyc
                // narrows the receiver by (to `PyList_Append`; without it, a generic method call).
                format!(
                    "({a}.append({x}) or len({a}) if type({a}) is list else _js_m_push({a}, {x}))"
                )
            }
            _ => {
                let b = &args[1];
                // J91-1: an index lies within half the safe range, so it needs no test either.
                // J91-2 (#341): an index keeps `type(b) is int` (mypyc's narrowing) and drops its
                // range test.
                let b_test = if is_int_literal(b) && b.trim_start_matches('-').len() < 16 {
                    String::new()
                } else if fb.idx {
                    format!(" and type({b}) is int")
                } else {
                    format!(" and type({b}) is int and -{HALF} <= {b} <= {HALF}")
                };
                if fa.idx && bind == *a {
                    let tests: Vec<String> = std::iter::once(format!("type({a}) is int"))
                        .chain(b_test.strip_prefix(" and ").map(|s| s.to_string()))
                        .collect();
                    guarded(format!("{a} + {b}"), tests, format!("_js_add({a}, {b})"))
                } else {
                    format!(
                        "({a} + {b} if type({bind}) is int{b_test} and -{HALF} <= {a} <= {HALF} else _js_add({a}, {b}))"
                    )
                }
            }
        };
        Py {
            code,
            prec: ATOM,
            ..value
        }
    }

    /// J90-P6 / J90-PF: where a guarded inline expansion may be written: a loop body of a
    /// function, outside a comprehension element.
    fn hot_here(&self) -> bool {
        !self.scopes.is_empty() && self.hot_comp == 0 && self.breaks.contains(&BreakTarget::Loop)
    }

    /// J90-PF: guarded inline expansion of a helper call that stands as a statement in a loop
    /// body of a function (RULES.md, *J90-PF rules*; where `hot` applies): `m.set(k, v)`,
    /// `xs.push(x)` and `xs[i] = v` are each written as an `if` whose first arm is the helper's
    /// own first branch under a guard at least as strict and whose `else` is the unchanged call.
    /// The receiver, key and value of `set` and of a store must each be a name or a literal (read
    /// again in the arm with no code run in between); a push's one item may be anything:
    /// `xs.append(x)` reads `xs` before it evaluates `x`, as JS reads the receiver first, and only
    /// one arm runs. The result is discarded, as the statement discards the call's.
    fn hot_stmt(&self, code: &str, p: &str, since: u64) -> Option<Vec<String>> {
        if !self.hot_here() {
            return None;
        }
        let (helper, args) = split_call(code)?;
        let name = |a: &str| is_name(a) && !matches!(a, "True" | "False" | "None");
        let index_literal = |a: &str| is_int_literal(a) && !a.starts_with('-') && a.len() < 16;
        const SAFE: &str = "9007199254740992";
        let q = format!("{p}    ");
        match (helper, args.as_slice()) {
            ("_js_m_set", [m, k, v]) if name(m) && simple_value(v) => {
                // J91-1 (#341): less the tests the receiver's and the key's facts answer (a
                // proven Map; a key proven a `str` or a safe int). `_keys is None` is a property of
                // the Map's contents, which a binding's fact does not prove, so it stays.
                let fk = self.proven(k, since);
                let key_test = if is_str_literal(k) || index_literal(k) {
                    String::new()
                } else if name(k) {
                    if fk.str_ || fk.int_ {
                        String::new()
                    } else {
                        format!(
                            "(type({k}) is str or type({k}) is int and -{SAFE} <= {k} <= {SAFE}) and "
                        )
                    }
                } else {
                    return None;
                };
                // J91-2 (#341): the receiver test stays for a proven Map, as for `get` (mypyc's
                // narrowing).
                let map_test = format!("type({m}) is _JsMap and ");
                Some(vec![
                    format!("{p}if {map_test}{key_test}{m}._keys is None:"),
                    format!("{q}{m}._entries[{k}] = {v}"),
                    format!("{p}else:"),
                    format!("{q}{code}"),
                ])
            }
            ("_js_m_push", [xs, _]) if name(xs) => {
                let item = &args[1];
                Some(vec![
                    format!("{p}if type({xs}) is list:"),
                    format!("{q}{xs}.append({item})"),
                    format!("{p}else:"),
                    format!("{q}{code}"),
                ])
            }
            ("_js_put", [xs, i, v]) if name(xs) && simple_operand(v) => {
                // J91-1 (#341): less the tests a receiver proven a list, and an index proven a
                // safe int (or an index), answer.
                let fi = self.proven(i, since);
                let i_test = if index_literal(i) {
                    format!("{i} < len({xs})")
                } else if name(i) && fi.idx {
                    // J91-2: `type(i) is int` stays, mypyc's narrowing.
                    format!("type({i}) is int and {i} < len({xs})")
                } else if name(i) {
                    // J91-2: a safe int that is not an index keeps every test (mypyc's narrowing).
                    format!("type({i}) is int and 0 <= {i} < len({xs})")
                } else {
                    return None;
                };
                // J91-2 (#341): the list test stays for a proven list (mypyc's narrowing).
                let list_test = format!("type({xs}) is list and ");
                Some(vec![
                    format!("{p}if {list_test}{i_test}:"),
                    format!("{q}{xs}[{i}] = {v}"),
                    format!("{p}else:"),
                    format!("{q}{code}"),
                ])
            }
            _ => None,
        }
    }

    fn expr_inner(&mut self, e: &Expression<'_>) -> Py {
        match e {
            Expression::BooleanLiteral(b) => Py {
                pure: true,
                ..Py::boolean(if b.value { "True" } else { "False" }, ATOM)
            },
            Expression::NullLiteral(_) => Py {
                pure: true,
                is_null: true,
                ..Py::atom("None")
            },
            Expression::NumericLiteral(n) => match py_number(n.value) {
                Some(code) => {
                    let prec = if code.starts_with('-') { UNARY } else { ATOM };
                    // J89-3: a literal Python spells as a float (`0.75`, `-0.0`, `1e+21`).
                    let is_f64 = code.contains(['.', 'e']);
                    // J91-1 (#341): a whole literal Python spells as an int (`py_number`: below
                    // 2**53, not -0) is a safe int, and one in `[0, IDX_MAX]` an index.
                    let is_int = !is_f64 && code.bytes().all(|b| b.is_ascii_digit());
                    let is_idx = is_int && n.value <= crate::types::IDX_MAX as f64;
                    Py {
                        is_num: true,
                        is_double: true,
                        is_f64,
                        is_int,
                        is_idx,
                        pure: true,
                        ..Py::new(code, prec)
                    }
                }
                None => self.refuse(n.span, "non-finite number literal"),
            },
            Expression::StringLiteral(s) => {
                let units: Vec<u16> = s.value.encode_utf16().collect();
                Py {
                    is_str: true,
                    pure: true,
                    safe_start: !units.first().is_some_and(|u| is_trail(*u)),
                    safe_end: !units.last().is_some_and(|u| is_lead(*u)),
                    ..Py::atom(py_str_utf16(units))
                }
            }
            Expression::TemplateLiteral(t) => self.template(t),
            Expression::Identifier(id) => {
                let name = id.name.as_str();
                // J103-UM3: an async arrow held for a host callback is handed to one, or to a kept
                // call's Promise-callable parameter in a kept body; a kept function is a value
                // only where a host callback is.
                if self.is_scoped(name) && self.host_arrows.contains(name) {
                    if self.callback_slots.contains(&id.span) || self.kept_args.contains(&id.span) {
                        return self.resolve(name, id.span);
                    }
                    return self.refuse(id.span, HOST_ARROW_READ_REFUSAL);
                }
                if !self.is_scoped(name)
                    && self.callback_slots.contains(&id.span)
                    && self.ctx.kept_fns.contains(name)
                {
                    return self.resolve(name, id.span);
                }
                if self.async_locals.contains(name) && self.kept_escape.contains(&id.span) {
                    return self.refuse(id.span, KEPT_BINDING_ESCAPE_REFUSAL);
                }
                // J103-UM2: a kept function's async arrow is only ever called; its promise held in
                // a const is read only where it is observed.
                if self.is_scoped(name) && self.kept_locals.contains(name) {
                    return self.refuse(id.span, "async function used as a value (it may only be called, as the operand of await)");
                }
                if self.is_scoped(name) && self.promise_locals.contains(name) {
                    if !self.promise_slots.contains(&id.span) {
                        return self.refuse(id.span, PROMISE_LOCAL_READ_REFUSAL);
                    }
                    self.consume_local(name);
                    // J103-UX (F3): observed here, so out of its block's live list.
                    if let Some(list) = self.live_of.get(name).cloned() {
                        let held = self.resolve(name, id.span);
                        return Py::atom(format!("_js_seen({list}, {})", held.code));
                    }
                }
                // J103-C1: an async function (or a Promise adapter) is only ever called, so every
                // call of it is seen and awaited; `Promise` itself is not in the subset.
                if !self.is_scoped(name) && self.async_fns.contains(name) {
                    return self.refuse(id.span, "async function used as a value (it may only be called, as the operand of await)");
                }
                // J103-CX: a Promise-callable binding is not aliased, stored or handed on unseen.
                if self.async_locals.contains(name) && !self.async_read_ok.contains(&id.span) {
                    return self.refuse(id.span, ASYNC_BINDING_REFUSAL);
                }
                if name == "Promise" && !self.is_local(name) {
                    return self.refuse(id.span, PROMISE_REFUSAL);
                }
                self.resolve(name, id.span)
            }
            Expression::ArrayExpression(a) => self.array(a),
            Expression::ObjectExpression(o) => self.object(o),
            Expression::BinaryExpression(b) => self.binary(b),
            Expression::LogicalExpression(l) => self.logical(l),
            Expression::UnaryExpression(u) => self.unary(u),
            Expression::ConditionalExpression(c) => {
                // J94-5P (G6-12): `Object.hasOwn(o, k) ? o[k] : undefined`, `o` and `k` names or
                // literals read twice by the source itself: `_js_own_get(o, k)`, the own value or
                // `undefined` (`dict.get` for a plain object and a `str` key, else the test and the
                // read as written here).
                if let Some((object, key)) = self.own_read(c) {
                    let (o, k) = (self.expr(object), self.expr(key));
                    if simple_operand(&o.code) && simple_operand(&k.code) {
                        return Py::atom(format!("_js_own_get({}, {})", o.code, k.code));
                    }
                }
                self.allow_async_read(&c.test);
                let test = self.expr(&c.test);
                let test = truthy(test);
                // J90-P: each branch under what the test being true (false) proves.
                let depth = self.narrow.len();
                self.narrow_on(&c.test, true);
                let yes = self.expr(&c.consequent);
                self.narrow.truncate(depth);
                self.narrow_on(&c.test, false);
                let no = self.expr(&c.alternate);
                self.narrow.truncate(depth);
                let code = Py::new(
                    format!("{} if {} else {}", yes.at(OR), test.at(OR), no.at(TERNARY)),
                    TERNARY,
                );
                yes.meet_into(&no, code)
            }
            Expression::CallExpression(c) => self.call(c),
            Expression::NewExpression(n) => self.new_expr(n),
            Expression::StaticMemberExpression(m) => {
                if m.optional {
                    return self.refuse(m.span, "optional chaining");
                }
                // J103-UM4: a held field is read only in its class's kept methods.
                if let Some(refused) = self.held_read(m) {
                    return refused;
                }
                // J103-U4: `new.target.name` in a constructor: the constructing class's name.
                if let Expression::NewTarget(_) = strip(&m.object) {
                    if m.property.name == "name"
                        && self.ctor.is_some_and(|(depth, _)| depth == self.rets.len())
                    {
                        return Py {
                            is_str: true,
                            ..Py::atom("_js_new_target_name(self)")
                        };
                    }
                    return self.refuse(
                        m.span,
                        "new.target other than new.target.name in a constructor",
                    );
                }
                // J103-C1: an async member is only ever called (`call` sees every call of it).
                // J103-CX: or read where `allow_async_read` allows it (a `null` or truth test).
                if self.ctx.async_members.contains(m.property.name.as_str())
                    && !self.async_read_ok.contains(&m.span)
                    && !self.declared_sync(&m.object, m.property.name.as_str(), false)
                {
                    return self.refuse(m.span, ASYNC_MEMBER_REFUSAL);
                }
                // J87-3: `Number.MAX_SAFE_INTEGER`, the constant; `process.env.NAME`, the adapter.
                if let Expression::Identifier(id) = strip(&m.object)
                    && id.name == "Number"
                    && m.property.name == "MAX_SAFE_INTEGER"
                    && !self.is_local("Number")
                {
                    return Py {
                        is_num: true,
                        is_double: true,
                        pure: true,
                        ..Py::atom("9007199254740991")
                    };
                }
                if self.is_process_env(&m.object) {
                    let key = py_str(m.property.name.as_str());
                    return self.process_env_read(key, m.span);
                }
                // J90-3: a constant of a namespace-imported Node module (`path.sep`): its adapter
                // row, read by name. Anything else of the namespace stays refused below.
                if let Expression::Identifier(id) = strip(&m.object)
                    && !self.is_scoped(id.name.as_str())
                    && let Some(module) = self.namespaces.get(id.name.as_str()).cloned()
                    && let Some(adapter) =
                        self.ctx.adapters.import(&module, m.property.name.as_str())
                    && adapter.kind == AdapterKind::Constant
                {
                    self.imports
                        .entry(self.ctx.adapter_module.clone())
                        .or_default()
                        .insert(adapter.py_name.to_string());
                    return Py {
                        pure: true,
                        ..Py::atom(adapter.py_name.to_string())
                    };
                }
                // J89-3: a Float64Array's `.length` (fixed when it is made); nothing else of it.
                if let Some(name) = self.typed_array(&m.object) {
                    if m.property.name != "length" {
                        let construct = format!("a Float64Array's .{}", m.property.name);
                        return self.refuse(m.span, construct);
                    }
                    let py = py_name(&name, false, false);
                    return Py {
                        pure: true,
                        ..returned(Ret::Num, format!("len({py})"))
                    };
                }
                // J88-2: `process.env` itself as a value (a default parameter): a snapshot of the
                // environment taken where it is read (`process_env_all`), which a read-only use
                // cannot tell from the live object.
                if m.property.name == "env"
                    && matches!(strip(&m.object), Expression::Identifier(p) if p.name == "process")
                    && !self.is_local("process")
                {
                    let Some(adapter) = self.ctx.adapters.global("process.env.all") else {
                        return self.refuse(m.span, "process.env as a value: no declared adapter");
                    };
                    self.imports
                        .entry(self.ctx.adapter_module.clone())
                        .or_default()
                        .insert(adapter.py_name.to_string());
                    return Py::atom(format!("{}()", adapter.py_name));
                }
                // J88-2: `process.pid`, the adapter.
                if let Expression::Identifier(id) = strip(&m.object)
                    && id.name == "process"
                    && m.property.name == "pid"
                    && !self.is_local("process")
                {
                    let Some(adapter) = self.ctx.adapters.global("process.pid") else {
                        return self.refuse(m.span, "process.pid: no declared adapter");
                    };
                    self.imports
                        .entry(self.ctx.adapter_module.clone())
                        .or_default()
                        .insert(adapter.py_name.to_string());
                    return returned(Ret::Num, format!("{}()", adapter.py_name));
                }
                // J88-2: `x.constructor`, as an object whose `name` is the constructor's name
                // (`_js_constructor_of`); the function itself is never handed out.
                if m.property.name == "constructor"
                    && !matches!(strip(&m.object), Expression::ThisExpression(_))
                {
                    let object = self.expr(&m.object);
                    return Py::atom(format!("_js_constructor_of({})", object.code));
                }
                // J86-R finding 3: this arm is never a call's callee (`call` takes that member
                // itself), so a callable name here is a method read as a value.
                // J87: unless the receiver's declared type makes the member a data field.
                if self.is_method_name(&m.object, m.property.name.as_str())
                    && !self.declared_data(&m.object, m.property.name.as_str())
                    && !self.declared_sync(&m.object, m.property.name.as_str(), true)
                    && !self.match_data(&m.object, m.property.name.as_str())
                    && !self.decl_field(&m.object, m.property.name.as_str())
                {
                    let construct = method_as_value(m.property.name.as_str());
                    return self.refuse(m.span, construct);
                }
                // J86: `this.x` is the attribute itself; `Object.prototype` a stand-in compared by
                // identity (`Object.getPrototypeOf(o) === Object.prototype`).
                if let Expression::ThisExpression(_) = strip(&m.object) {
                    return self.this_member(m.property.name.as_str(), m.span);
                }
                if let Expression::Identifier(id) = strip(&m.object)
                    && id.name == "Object"
                    && m.property.name == "prototype"
                    && !self.is_local("Object")
                {
                    return Py {
                        pure: true,
                        ..Py::atom("_JS_OBJECT_PROTOTYPE")
                    };
                }
                // J91-3 (#341): `.length` / `.size` of a local reads it without letting it escape.
                if matches!(m.property.name.as_str(), "length" | "size") {
                    self.seal_next(&m.object, Seal::Use);
                }
                self.str_spread = None;
                let object = self.member_object(&m.object);
                // J94-4P: `[...s].length`, `s` a proven `str`: `len(s)`. Python iterates a `str`
                // by code point, so `[*s]` holds `len(s)` items whatever `s` holds; the list is
                // not built. (JS counts code points too, the J94-3P for-of argument.)
                if let Some(arg) = self.str_spread.take()
                    && m.property.name == "length"
                    && matches!(strip(&m.object), Expression::ArrayExpression(_))
                    && object.code == format!("[*{arg}]")
                {
                    return len_idx(returned(Ret::Num, format!("len({arg})")));
                }
                // J87: a read of an optimistic value is optimistic too (`types::Fact::top`).
                if object.top {
                    let read = match m.property.name.as_str() {
                        "length" => format!("_js_len({})", object.code),
                        "size" => format!("_js_size({})", object.code),
                        prop => format!("_js_get({}, {})", object.code, py_str(prop)),
                    };
                    return Py::atom(read).with_fact(None);
                }
                match m.property.name.as_str() {
                    // A known number only on a known string: on any other receiver `.length` is
                    // whatever the object holds (`{length: '1'}`), so it is compared, added and
                    // equated through the runtime, as any unknown value is (J85-R2 L1).
                    // J87: a proven `str` counts UTF-16 units without the dispatch; a proven list
                    // is its Python length.
                    "length" if object.is_str => match self.units_of(&m.object, true) {
                        Some(units) => len_idx(returned(Ret::Num, format!("len({units})"))),
                        None => {
                            len_idx(returned(Ret::Num, format!("_js_str_len({})", object.code)))
                        }
                    },
                    // J94-4P: `s.split(sep).length` (the call itself, `_js_m_split(s, sep)`) is
                    // `_js_split_len(s, sep)`: the count of `sep`'s units in `s`'s plus one for a
                    // non-empty `str` separator of a `str`, else the general call's `len`.
                    "length"
                        if object.is_list
                            && let Some(inner) = object
                                .code
                                .strip_prefix("_js_m_split(")
                                .and_then(|c| c.strip_suffix(')'))
                                .filter(|i| one_expression(i)) =>
                    {
                        len_idx(returned(Ret::Num, format!("_js_split_len({inner})")))
                    }
                    "length" if object.is_list => {
                        len_idx(returned(Ret::Num, format!("len({})", object.code)))
                    }
                    "length" => Py::atom(format!("_js_len({})", object.code)),
                    "size" => Py::atom(format!("_js_size({})", object.code)),
                    prop => {
                        // J103-U3: a receiver proven a `dict` (`dict_read`).
                        let read = self.dict_read(&object, prop).unwrap_or_else(|| {
                            Py::atom(format!("_js_get({}, {})", object.code, py_str(prop)))
                        });
                        self.frozen_member(&object, read)
                    }
                }
            }
            Expression::ComputedMemberExpression(m) => {
                if m.optional {
                    return self.refuse(m.span, "optional chaining");
                }
                // J87-3: `process.env[name]`, through the adapter.
                if self.is_process_env(&m.object) {
                    let key = self.expr(&m.expression);
                    return self.process_env_read(key.code, m.span);
                }
                // J89-3: an element of a Float64Array: a float, or `undefined` for a key that is
                // not a valid index (`_js_ta_get`); in the proven copy of a counted loop, at the
                // loop variable, the element itself.
                if let Some(name) = self.typed_array(&m.object) {
                    let py = py_name(&name, false, false);
                    if self.is_fast_index(&m.expression)
                        && self.fast.as_ref().is_some_and(|f| f.typed.contains(&name))
                    {
                        let var = py_name(&self.fast.as_ref().unwrap().var, false, false);
                        return Py {
                            pure: true,
                            ..Py::atom(format!("{py}[{var}]")).with_fact(Some(&Fact::f64()))
                        };
                    }
                    let key = self.expr(&m.expression);
                    return Py::atom(format!("_js_ta_get({py}, {})", key.code))
                        .with_fact(Some(&Fact::or_undefined(Fact::f64())));
                }
                // J89-3: in the proven copy of a counted loop, an element of a plain array its guard
                // checked (`_js_doubles`): a proven number. J90-P3: at `i + c` too, and an element
                // of an array the guard only bounds-checked, read as it is (proving nothing).
                if let Some(c) = self.fast_offset(&m.expression)
                    && let Expression::Identifier(id) = strip(&m.object)
                    && let Some(fast) = self.fast.as_ref()
                    && (fast.plain.contains(id.name.as_str())
                        || fast.pass.contains(id.name.as_str()))
                {
                    let fact = if fast.plain.contains(id.name.as_str()) {
                        Fact::num()
                    } else {
                        Fact::default()
                    };
                    let py = py_name(id.name.as_str(), false, false);
                    let var = py_name(&fast.var, false, false);
                    let at = if c == 0 { var } else { format!("{var} + {c}") };
                    return Py {
                        pure: true,
                        ..Py::atom(format!("{py}[{at}]")).with_fact(Some(&fact))
                    };
                }
                // A literal key is a name (`xs['map']`); a computed one is checked at run time
                // (`_js_get` raises on a method name the receiver's JS type carries).
                if let Expression::StringLiteral(key) = strip(&m.expression)
                    && let Some(name) = key.value.as_str()
                    && self.is_method_name(&m.object, name)
                    && !self.declared_data(&m.object, name)
                    && !self.decl_field(&m.object, name)
                    && !self.record_read(&m.object, name)
                {
                    let construct = method_as_value(name);
                    return self.refuse(m.span, construct);
                }
                let literal_index = match strip(&m.expression) {
                    Expression::NumericLiteral(n) if n.value >= 0.0 && n.value.fract() == 0.0 => {
                        Some(n.value as usize)
                    }
                    _ => None,
                };
                let object = if literal_index.is_some() {
                    match strip_parens(&m.object) {
                        Expression::Identifier(id) if self.is_scoped(id.name.as_str()) => {
                            self.peek(&m.object)
                        }
                        _ => self.member_object(&m.object),
                    }
                } else {
                    self.member_object(&m.object)
                };
                let key = self.expr(&m.expression);
                if object.top || key.top {
                    return Py::atom(format!("_js_get({}, {})", object.code, key.code))
                        .with_fact(None);
                }
                // J103-U3: `o['k']`, `o` proven a `dict` (`dict_read`).
                if let Expression::StringLiteral(k) = strip(&m.expression)
                    && let Some(k) = k.value.as_str()
                    && let Some(read) = self.dict_read(&object, k)
                {
                    return self.frozen_member(&object, read);
                }
                // J94-4P: a module `const` bound to a plain object literal (`plain_objects`, a
                // `dict` whatever was done to it) read by a name proven a `str`: the dict's own
                // value or `undefined`, which is `_js_get`'s first branch for that pair, unless the
                // key names an `Object.prototype` member, which `_js_get` itself answers (its own
                // value, or the refusal of the inherited one).
                if key.is_str
                    && is_name(&key.code)
                    && let Expression::Identifier(id) = strip_parens(&m.object)
                    && !self.is_scoped(id.name.as_str())
                    && self.plain_objects.contains(id.name.as_str())
                {
                    let (o, k) = (&object.code, &key.code);
                    // A key that is one code point (a for-of `const` over a proven `str`) names no
                    // `Object.prototype` member: each of those names is longer.
                    let read = if self.is_code_point(&m.expression) {
                        Py::atom(format!("{o}.get({k}, _JS_UNDEFINED)"))
                    } else {
                        Py::new(
                            format!(
                                "{o}.get({k}, _JS_UNDEFINED) if {k} not in _JS_OBJECT_PROTO_NAMES else _js_get({o}, {k})"
                            ),
                            TERNARY,
                        )
                    };
                    return self.frozen_member(&object, read);
                }
                // J87: an index into a proven `str` is a `str` or `undefined`.
                let unit = |code: Py| Py {
                    nn: Some(Box::new(Fact::str_())),
                    no_null: true,
                    ..code
                };
                // J87: a hoisted view is indexed inline (a simple key) or by `_js_units_at`.
                if let Some(units) = self.units_of(&m.object, object.is_str) {
                    if let Some(k) = literal_index {
                        return unit(Py::new(
                            format!("{units}[{k}] if len({units}) > {k} else _JS_UNDEFINED"),
                            TERNARY,
                        ));
                    }
                    if key.pure && key.prec == ATOM {
                        let k = &key.code;
                        return unit(Py::new(
                            format!(
                                "{units}[{k}] if type({k}) is int and 0 <= {k} < len({units}) else _js_str_at({}, {k})",
                                object.code
                            ),
                            TERNARY,
                        ));
                    }
                    return unit(Py::atom(format!(
                        "_js_units_at({units}, {}, {})",
                        object.code, key.code
                    )));
                }
                // J87: an index into a proven `str` or list skips the receiver dispatch.
                if object.is_str {
                    return unit(Py::atom(format!(
                        "_js_str_at({}, {})",
                        object.code, key.code
                    )));
                }
                // J87: a literal index into a fresh (or held) array of known length is that element.
                if object.is_list
                    && let (Some(k), Some(tuple)) = (literal_index, &object.tuple)
                    && let Some(element) = tuple.get(k)
                {
                    // Shallow: the element's own array may be mutated through this one.
                    let element = element.shallow();
                    return Py::atom(format!("{}[{k}]", object.at(ATOM))).with_fact(Some(&element));
                }
                if object.is_list {
                    return Py::atom(format!("_js_list_at({}, {})", object.code, key.code));
                }
                // J90-PF: inside a loop body, a read by a key proven a number, of a receiver and a
                // key that are names: the list's element when the receiver is a list and the key
                // an int index inside it (`_js_get`'s own branch for that pair), else `_js_get`.
                let index_literal =
                    literal_index.is_some() && is_int_literal(&key.code) && key.code.len() < 16;
                let read = if key.is_num
                    && self.hot_here()
                    && is_name(&object.code)
                    && (is_name(&key.code) || index_literal)
                {
                    let (o, k) = (&object.code, &key.code);
                    // J91-1 (#341): less the tests a key proven a safe int (or an index) answers.
                    // J91-2: an index keeps `type(k) is int`, the test mypyc narrows `k` by (no
                    // test is left for a literal, which mypyc already types an int).
                    let k_test = if index_literal {
                        format!("{k} < len({o})")
                    } else if key.is_idx && !key.top {
                        format!("type({k}) is int and {k} < len({o})")
                    } else {
                        // J91-2: a safe int that is not an index keeps every test (its sign
                        // test, and `type(k) is int` for mypyc).
                        format!("type({k}) is int and 0 <= {k} < len({o})")
                    };
                    Py::atom(format!(
                        "({o}[{k}] if type({o}) is list and {k_test} else _js_get({o}, {k}))"
                    ))
                } else {
                    Py::atom(format!("_js_get({}, {})", object.code, key.code))
                };
                // J87: element 0 of what `exec` returned is the matched `str` (reading it from
                // `null` is the TypeError JS raises too).
                if object.is_match
                    && matches!(strip(&m.expression), Expression::NumericLiteral(n) if n.value == 0.0)
                {
                    return Py {
                        is_str: true,
                        ..read
                    };
                }
                self.frozen_member(&object, read)
            }
            Expression::RegExpLiteral(r) => self.regex(r),
            Expression::ParenthesizedExpression(p) => self.expr(&p.expression),
            // J103-CX: a cast's object type is held to `check_inline_async` as an annotation is.
            Expression::TSAsExpression(x) => {
                self.check_inline_async(&x.type_annotation, x.span);
                self.expr(&x.expression)
            }
            Expression::TSSatisfiesExpression(x) => {
                self.check_inline_async(&x.type_annotation, x.span);
                self.expr(&x.expression)
            }
            Expression::TSNonNullExpression(x) => self.expr(&x.expression),
            Expression::TSTypeAssertion(x) => {
                self.check_inline_async(&x.type_annotation, x.span);
                self.expr(&x.expression)
            }
            Expression::TSInstantiationExpression(x) => self.expr(&x.expression),
            // J88-2: an arrow used as a value (passed to a function, say) is a nested `def` emitted
            // before the statement, which closes over the enclosing locals as the arrow does;
            // refused inside a callback lambda (whose parameters the `def` could not see) and,
            // by `nested_def`, inside a loop.
            Expression::ArrowFunctionExpression(a) => self.hoisted_arrow(a),
            Expression::ThisExpression(t) => {
                if self.before_super {
                    self.refuse(t.span, "this before super(...)")
                } else if self.class_ctx.is_some() {
                    Py {
                        pure: true,
                        ..Py::atom("self")
                    }
                } else {
                    self.refuse(t.span, "this outside a class")
                }
            }
            // J103-C1: `await e` is `e`. Under the subset every async call is the operand of an
            // `await` (`call`), so the call has run to its end, effects and throw included, before
            // anything after the `await` runs, on Node as in Python.
            Expression::AwaitExpression(a) => {
                if self.rets.is_empty() {
                    return self.refuse(a.span, "await outside an async function");
                }
                // J103-UM2: the async functions whose body awaits (an erased one runs its awaits
                // at once in Python), observed only where a kept function could wait on one.
                if !self.ctx.kept_fns.is_empty()
                    && let Some((f, _)) = &self.cur_fn
                {
                    self.observed.awaiting.insert(f.clone());
                }
                let depth = self.rets.len();
                if matches!(self.async_fn, Some((AsyncMode::Kept, at, _, _)) if at == depth) {
                    // The operand is where a kept function observes a promise.
                    self.promise_slots.insert(strip(&a.argument).span());
                    if self.async_concurrent {
                        return self.concurrent_await(a);
                    }
                    // J103-UM3: the await of a call through a Promise-callable binding is a real
                    // one (`concurrent_await`): the function runs work at once.
                    if let Expression::CallExpression(c) = strip(&a.argument)
                        && self.is_promise_binding(&c.callee)
                    {
                        self.note_concurrent();
                    }
                }
                let saved = self.awaited_call.take();
                let mut kept = false;
                if let Expression::CallExpression(c) = strip(&a.argument) {
                    self.awaited_call = Some(c.span);
                    kept = self.is_kept_callee(&c.callee);
                    if kept {
                        self.note_kept_edge(&c.callee);
                    }
                }
                let value = self.expr(&a.argument);
                self.awaited_call = saved;
                if !kept {
                    // J103-UX3 (M2): erased, the await of a call through a VALUE (a
                    // Promise-callable parameter, a field, a local) is the call itself. In a host
                    // file that keeps functions that value may be an `async def` (the one a kept
                    // chain is handed): its coroutine is run to its end where a boundary awaits it
                    // (`_js_cross`: the boundary's row names the crossing), and refused anywhere
                    // else (`_js_erased`), never left un-awaited.
                    if self.ctx.mixed
                        && let Expression::CallExpression(c) = strip(&a.argument)
                        && self.calls_a_value(&c.callee)
                    {
                        let depth = self.rets.len();
                        let crossing = matches!(
                            self.async_fn,
                            Some((AsyncMode::Boundary, at, ..)) if at == depth
                        );
                        let helper = if crossing { "_js_cross" } else { "_js_erased" };
                        return Py::atom(format!("{helper}({})", value.code));
                    }
                    return value;
                }
                // J103-UM1: the call answers a coroutine. A kept function awaits it; a boundary
                // runs it to its end (`_js_run_sync`); any other function may not reach it.
                let depth = self.rets.len();
                let lambdas = self.lambda_caps.len();
                match &mut self.async_fn {
                    Some((AsyncMode::Kept, at, open, n)) if *at == depth => {
                        if lambdas > *open {
                            return self.refuse(a.span, KEPT_IN_LAMBDA_REFUSAL);
                        }
                        *n += 1;
                        Py::atom(format!("(await {})", value.code))
                    }
                    Some((AsyncMode::Boundary, at, _, n)) if *at == depth => {
                        *n += 1;
                        Py::atom(format!("_js_run_sync({})", value.code))
                    }
                    _ => {
                        // J103-UM5: a kept export of another module is named by its module.
                        let from = match strip(&a.argument) {
                            Expression::CallExpression(c) => match strip(&c.callee) {
                                Expression::Identifier(id) if !self.is_scoped(id.name.as_str()) => {
                                    self.kept_imports.get(id.name.as_str()).cloned()
                                }
                                _ => None,
                            },
                            _ => None,
                        };
                        match from {
                            Some(module) => self.refuse(a.span, kept_import_in_erased(&module)),
                            None => self.refuse(a.span, KEPT_IN_ERASED_REFUSAL),
                        }
                    }
                }
            }
            Expression::YieldExpression(y) => self.refuse(y.span, "yield"),
            Expression::ClassExpression(c) => self.refuse(c.span, "class"),
            Expression::FunctionExpression(f) => self.refuse(f.span, "function expression"),
            Expression::AssignmentExpression(a) => {
                self.refuse(a.span, "assignment inside an expression")
            }
            Expression::UpdateExpression(u) => self.refuse(u.span, "update expression (++/--)"),
            Expression::ChainExpression(c) => self.chain(c),
            Expression::SequenceExpression(s) => self.refuse(s.span, "comma operator"),
            Expression::TaggedTemplateExpression(t) => self.refuse(t.span, "tagged template"),
            // J86: a BigInt is `_JsBigInt` (exact, never equal to a number).
            // J103-U2: a fresh `_JsBigInt` itself (`types::Fact::big`).
            Expression::BigIntLiteral(b) => Py {
                pure: true,
                is_big: true,
                is_bigint: true,
                ..Py::atom(format!("_JsBigInt({})", b.value.as_str()))
            },
            other => self.refuse(other.span(), "expression"),
        }
    }

    /// J87-3: `o?.k` / `o?.[k]`, one optional member read whose object holds no other optional link
    /// (`_js_opt_get`: `undefined` when `o` is null or undefined, else the read). An optional call,
    /// a link after the optional one (`o?.k.j`) and a chain of them stay refused.
    fn chain(&mut self, c: &ChainExpression<'_>) -> Py {
        fn has_optional(e: &Expression<'_>) -> bool {
            match strip(e) {
                Expression::StaticMemberExpression(m) => m.optional || has_optional(&m.object),
                Expression::ComputedMemberExpression(m) => m.optional || has_optional(&m.object),
                Expression::CallExpression(call) => call.optional || has_optional(&call.callee),
                _ => false,
            }
        }
        let (object, key, optional, span) = match &c.expression {
            ChainElement::StaticMemberExpression(m) => {
                let name = m.property.name.as_str();
                if self.is_method_name(&m.object, name) && !self.declared_data(&m.object, name) {
                    let construct = method_as_value(name);
                    return self.refuse(m.span, construct);
                }
                (&m.object, None, m.optional, m.span)
            }
            ChainElement::ComputedMemberExpression(m) => {
                if let Expression::StringLiteral(key) = strip(&m.expression)
                    && let Some(name) = key.value.as_str()
                    && self.is_method_name(&m.object, name)
                    && !self.declared_data(&m.object, name)
                {
                    let construct = method_as_value(name);
                    return self.refuse(m.span, construct);
                }
                (&m.object, Some(&m.expression), m.optional, m.span)
            }
            _ => return self.refuse(c.span, "optional chaining other than one member read"),
        };
        if !optional || has_optional(object) {
            return self.refuse(span, "optional chaining other than one member read");
        }
        let object = self.member_object(object);
        let key = match (key, &c.expression) {
            (Some(e), _) => self.expr(e).code,
            (None, ChainElement::StaticMemberExpression(m)) => py_str(m.property.name.as_str()),
            (None, _) => unreachable!("a static member read"),
        };
        Py::atom(format!("_js_opt_get({}, {key})", object.code))
    }

    /// J87-3: `e` is `process.env`, with `process` the Node global (not a binding).
    fn is_process_env(&self, e: &Expression<'_>) -> bool {
        matches!(strip(e), Expression::StaticMemberExpression(env)
            if env.property.name == "env"
                && !env.optional
                && matches!(strip(&env.object), Expression::Identifier(p)
                    if p.name == "process" && !self.is_local("process")))
    }

    /// J87-3: a read of the process environment (`adapters.rs`, `process.env`): a string, or
    /// `undefined` when the variable is unset.
    fn process_env_read(&mut self, key: String, span: Span) -> Py {
        let Some(adapter) = self.ctx.adapters.global("process.env") else {
            return self.refuse(span, "process.env read: no declared adapter");
        };
        self.imports
            .entry(self.ctx.adapter_module.clone())
            .or_default()
            .insert(adapter.py_name.to_string());
        Py {
            no_null: true,
            ..Py::atom(format!("{}({key})", adapter.py_name))
        }
    }

    /// J87-3: `a ** b` of two non-negative integer literals whose power is an integer a double
    /// holds exactly (at most 2^53), folded to that integer: the one exponentiation whose JS
    /// value is beyond doubt. Every other `**` is refused (V8's `**` and CPython's `pow` part in
    /// the last bit for some operands, and a negative base or a fraction has JS-only rules).
    fn exponent(&mut self, b: &BinaryExpression<'_>) -> Py {
        let literal = |e: &Expression<'_>| match strip(e) {
            Expression::NumericLiteral(n)
                if n.value >= 0.0 && n.value.fract() == 0.0 && n.value <= 1e15 =>
            {
                Some(n.value as u128)
            }
            _ => None,
        };
        if let (Some(base), Some(power)) = (literal(&b.left), literal(&b.right))
            && let Ok(power) = u32::try_from(power)
            && let Some(value) = base.checked_pow(power)
            && value <= 1u128 << 53
        {
            return Py {
                is_num: true,
                is_double: true,
                pure: true,
                ..Py::atom(value.to_string())
            };
        }
        self.refuse(
            b.span,
            "operator ** other than of two integer literals with an exact result",
        )
    }

    fn template(&mut self, t: &TemplateLiteral<'_>) -> Py {
        // Each part: its code, and whether its ends are known safe (SUBSET.md, Strings: a junction
        // where a lead surrogate may meet a trail surrogate is joined by `_js_cat`, J86).
        let mut parts: Vec<(String, bool, bool)> = Vec::new();
        for (i, quasi) in t.quasis.iter().enumerate() {
            match quasi.value.cooked {
                Some(cooked) => {
                    let units: Vec<u16> = cooked.encode_utf16().collect();
                    if !units.is_empty() {
                        parts.push((
                            py_str_utf16(units.iter().copied()),
                            !is_trail(units[0]),
                            !is_lead(units[units.len() - 1]),
                        ));
                    }
                }
                None => {
                    return self.refuse(quasi.span, "template escape");
                }
            }
            if let Some(e) = t.expressions.get(i) {
                let value = self.expr(e);
                let code = if value.is_str {
                    value.at(ADD + 1)
                } else {
                    format!("_js_str({})", value.code)
                };
                parts.push((code, value.safe_start, value.safe_end));
            }
        }
        if parts.is_empty() {
            return Py {
                is_str: true,
                pure: true,
                safe_start: true,
                safe_end: true,
                ..Py::atom("\"\"")
            };
        }
        let safe_start = parts[0].1;
        // J94-9P (G6-18): five parts or more, every junction safe (no `_js_cat`): one `"".join`
        // of the parts in order. Each part is an exact `str` (a literal, a proven `str` or
        // `_js_str(...)`), so the join is the `+` chain's string, the parts evaluated left to
        // right as the chain evaluates them; CPython and mypyc copy each `+` intermediate.
        if parts.len() >= TEMPLATE_JOIN_MIN && parts.windows(2).all(|w| w[0].2 || w[1].1) {
            let safe_end = parts[parts.len() - 1].2;
            let items: Vec<String> = parts.into_iter().map(|(code, _, _)| code).collect();
            return Py {
                is_str: true,
                safe_start,
                safe_end,
                ..Py::atom(format!("\"\".join(({}))", items.join(", ")))
            };
        }
        let mut parts = parts.into_iter();
        let (first, _, mut end_safe) = parts.next().expect("not empty");
        let mut code = first;
        let mut prec = ATOM;
        for (part, start_safe, part_end_safe) in parts {
            if end_safe || start_safe {
                code = format!("{code} + {part}");
                prec = ADD;
            } else {
                code = format!("_js_cat({code}, {part})");
                prec = ATOM;
            }
            end_safe = part_end_safe;
        }
        Py {
            is_str: true,
            safe_start,
            safe_end: end_safe,
            ..Py::new(code, prec)
        }
    }

    fn array(&mut self, a: &ArrayExpression<'_>) -> Py {
        let mut items = Vec::new();
        let mut facts = Vec::new();
        let mut spread = false;
        let mut single_str = None;
        for element in &a.elements {
            match element {
                ArrayExpressionElement::SpreadElement(s) => {
                    self.generator_call_ok =
                        matches!(strip(&s.argument), Expression::CallExpression(_));
                    // J103-U3: `[...xs]` iterates `xs` where it is read (`Seal::Use`).
                    self.seal_next(&s.argument, Seal::Use);
                    let value = self.expr(&s.argument);
                    self.generator_call_ok = false;
                    items.push(format!("*{}", value.at(ATOM)));
                    spread = true;
                    if a.elements.len() == 1 && value.is_str && !value.top {
                        single_str = Some(value.at(ATOM));
                    }
                }
                ArrayExpressionElement::Elision(e) => {
                    self.refuse(e.span, "array hole");
                }
                other => {
                    let e = other
                        .as_expression()
                        .expect("an array element is an expression");
                    let value = self.expr(e);
                    facts.push(value.fact());
                    items.push(value.code);
                }
            }
        }
        // J87: a fresh list; without a spread, its exact length and each element's facts.
        let tuple = if spread { None } else { Some(facts) };
        // J91-3 (#341): no element at all is vacuously anything (`Fact::top`, the identity of a
        // meet), so `[]` met with an `own` list keeps that list's `elem`.
        let elem = tuple.as_ref().map(|facts| {
            let mut all = facts.iter();
            Box::new(match all.next() {
                Some(first) => all.fold(first.clone(), |acc, f| acc.meet(f)),
                None => Fact::top(),
            })
        });
        self.str_spread = single_str;
        Py {
            pure: items.is_empty(),
            is_list: true,
            // J91-3: a list just made: nothing else holds it.
            own: true,
            tuple,
            elem,
            ..Py::atom(format!("[{}]", items.join(", ")))
        }
    }

    fn object(&mut self, o: &ObjectExpression<'_>) -> Py {
        let mut items = Vec::new();
        // J87: what every property value is (kept only by a frozen module object).
        let mut values: Option<Fact> = None;
        let mut spread = false;
        for property in &o.properties {
            match property {
                // J86: `{...x}` copies x's own enumerable properties (`_js_spread`), in place.
                ObjectPropertyKind::SpreadProperty(s) => {
                    let value = self.expr(&s.argument);
                    items.push(format!("**_js_spread({})", value.code));
                    spread = true;
                }
                ObjectPropertyKind::ObjectProperty(p) => {
                    if p.method || p.kind != PropertyKind::Init {
                        self.refuse(p.span, "object method or accessor");
                        continue;
                    }
                    if p.computed {
                        self.refuse(p.span, "computed property key");
                        continue;
                    }
                    let key = match &p.key {
                        PropertyKey::StaticIdentifier(id) => id.name.to_string(),
                        PropertyKey::StringLiteral(s) => match s.value.as_str() {
                            Some(text) => text.to_string(),
                            None => {
                                self.refuse(s.span, "property key with a lone surrogate");
                                continue;
                            }
                        },
                        other => {
                            self.refuse(other.span(), "property key");
                            continue;
                        }
                    };
                    if is_array_index(&key) {
                        self.refuse(p.span, "integer-like property key");
                        continue;
                    }
                    let value = self.expr(&p.value);
                    let fact = value.fact();
                    values = Some(match values {
                        Some(all) => all.meet(&fact),
                        None => fact,
                    });
                    items.push(format!("{}: {}", py_str(&key), value.code));
                }
            }
        }
        // J103-U3: a dict display (a `**_js_spread` item included) is a `dict` itself.
        Py {
            pure: items.is_empty(),
            is_dict: true,
            elem: values.filter(|_| !spread).map(Box::new),
            ..Py::atom(format!("{{{}}}", items.join(", ")))
        }
    }

    fn binary(&mut self, b: &BinaryExpression<'_>) -> Py {
        use BinaryOperator as Op;
        // J103-CX: a Promise-callable name or member compared with `null` / `undefined`.
        if b.operator.is_equality() {
            if is_nullish_literal(&b.right) {
                self.allow_async_read(&b.left);
            } else if is_nullish_literal(&b.left) {
                self.allow_async_read(&b.right);
            }
        }
        match b.operator {
            Op::StrictEquality | Op::StrictInequality => {
                let negate = b.operator == Op::StrictInequality;
                self.strict_eq(&b.left, &b.right, negate)
            }
            Op::Equality | Op::Inequality => {
                let negate = b.operator == Op::Inequality;
                let other = if is_nullish_literal(&b.right) {
                    &b.left
                } else if is_nullish_literal(&b.left) {
                    &b.right
                } else {
                    return self.refuse(b.span, "loose equality other than == null");
                };
                let value = self.peek(other);
                let test = format!("_js_is_nullish({})", value.code);
                if negate {
                    Py::boolean(format!("not {test}"), NOT)
                } else {
                    Py::boolean(test, ATOM)
                }
            }
            Op::LessThan | Op::LessEqualThan | Op::GreaterThan | Op::GreaterEqualThan => {
                let (left, right) = (self.expr(&b.left), self.expr(&b.right));
                if !(left.is_num && right.is_num) {
                    // Not two known numbers: JS's Abstract Relational Comparison, in the runtime.
                    // Two strings compare by UTF-16 code unit (Python's `<` is by code point),
                    // and anything else goes through ToPrimitive and ToNumber (SUBSET.md).
                    let helper = match b.operator {
                        Op::LessThan => "_js_lt",
                        Op::LessEqualThan => "_js_le",
                        Op::GreaterThan => "_js_gt",
                        _ => "_js_ge",
                    };
                    return Py::boolean(format!("{helper}({}, {})", left.code, right.code), ATOM);
                }
                let left = js_num(left);
                let right = js_num(right);
                Py::boolean(
                    format!(
                        "{} {} {}",
                        left.at(CMP + 1),
                        b.operator.as_str(),
                        right.at(CMP + 1)
                    ),
                    CMP,
                )
            }
            Op::Subtraction | Op::Addition | Op::Multiplication | Op::Division | Op::Remainder => {
                let left = self.expr(&b.left);
                let right = self.expr(&b.right);
                arith(b.operator, left, right)
            }

            Op::Exponential => self.exponent(b),
            // J88-2: `a << b`, folded when both are small non-negative integer literals.
            Op::ShiftLeft => {
                if let (Expression::NumericLiteral(l), Expression::NumericLiteral(r)) =
                    (strip(&b.left), strip(&b.right))
                    && l.value >= 0.0
                    && l.value.fract() == 0.0
                    && r.value >= 0.0
                    && r.value.fract() == 0.0
                    && r.value < 31.0
                    && l.value < 2f64.powi(31 - r.value as i32)
                {
                    let folded = (l.value as i64) << (r.value as i64);
                    return Py {
                        is_num: true,
                        is_double: true,
                        pure: true,
                        ..Py::atom(folded.to_string())
                    };
                }
                let left = self.expr(&b.left);
                let right = self.expr(&b.right);
                // J103-U6 (B4): an operand proven a BigInt (never an optimistic one here: `<<`
                // of anything else keeps its J88-2 lowering and fact).
                if !left.top
                    && !right.top
                    && let Some(big) = big_bitwise("_js_big_shl", &left, &right)
                {
                    return big;
                }
                returned(Ret::Num, format!("_js_shl({}, {})", left.code, right.code))
            }
            // J89-4a: `a >> b`, the sign-propagating shift (`_js_sar`: ToInt32 of the left, the
            // count mod 32; a Python `>>` of an int in Int32 range is the same arithmetic shift).
            Op::ShiftRight => {
                let left = self.expr(&b.left);
                let right = self.expr(&b.right);
                if !left.top
                    && !right.top
                    && let Some(big) = big_bitwise("_js_big_sar", &left, &right)
                {
                    return big;
                }
                returned(Ret::Num, format!("_js_sar({}, {})", left.code, right.code))
            }
            // J103-U6 (B4): `&`, `|`, `^` (ToInt32 of each operand, an int in Int32 range) and
            // `>>>` (ToUint32 of the left, an int in [0, 2**32)); two whole literals in Int32 range
            // folded. An operand proven a BigInt takes the BigInt helper (`big_bitwise`).
            Op::BitwiseAnd | Op::BitwiseOR | Op::BitwiseXOR | Op::ShiftRightZeroFill => {
                let (helper, big) = match b.operator {
                    Op::BitwiseAnd => ("_js_band", "_js_big_and"),
                    Op::BitwiseOR => ("_js_bor", "_js_big_or"),
                    Op::BitwiseXOR => ("_js_bxor", "_js_big_xor"),
                    _ => ("_js_ushr", "_js_big_ushr"),
                };
                if b.operator != Op::ShiftRightZeroFill
                    && let (Expression::NumericLiteral(l), Expression::NumericLiteral(r)) =
                        (strip(&b.left), strip(&b.right))
                    && let (Some(l), Some(r)) = (int32_literal(l.value), int32_literal(r.value))
                {
                    let folded = match b.operator {
                        Op::BitwiseAnd => l & r,
                        Op::BitwiseOR => l | r,
                        _ => l ^ r,
                    };
                    return Py {
                        is_num: true,
                        is_double: true,
                        is_int: true,
                        pure: true,
                        ..Py::atom(folded.to_string())
                    };
                }
                let left = self.expr(&b.left);
                let right = self.expr(&b.right);
                if let Some(big) = big_bitwise(big, &left, &right) {
                    return big;
                }
                let value = Py {
                    is_int: true,
                    ..returned(Ret::Num, format!("{helper}({}, {})", left.code, right.code))
                };
                if b.operator == Op::ShiftRightZeroFill {
                    len_idx(value)
                } else {
                    value
                }
            }
            // J86: `key in obj`, own keys plus what Object.prototype supplies.
            Op::In => {
                let key = self.expr(&b.left);
                let object = self.expr(&b.right);
                Py::boolean(format!("_js_in({}, {})", key.code, object.code), ATOM)
            }
            // J86: `x instanceof C` for a compiled class or a built-in Error class.
            Op::Instanceof => {
                let value = self.expr(&b.left);
                match self.class_ref(&b.right) {
                    Some(class) => {
                        // J90-P7: through `_js_instanceof`, which mypyc compiles as the builtin.
                        Py::boolean(format!("_js_instanceof({}, {class})", value.code), ATOM)
                    }
                    // G7-2 (J95-1C): `x instanceof Map`, the builtin (not a compiled class or a
                    // local of that name): every Map the subset makes is a `_JsMap` (`new Map`,
                    // J91-1) and nothing else is one, so the test is `isinstance(x, _JsMap)`. A
                    // plain object (a `dict`), a Set and an adapter's Python value answer false.
                    None if matches!(strip(&b.right), Expression::Identifier(id)
                        if id.name == "Map"
                            && !self.is_local("Map")
                            && !self.scopes.iter().any(|s| s.contains("Map"))
                            && !self.classes.contains_key("Map")) =>
                    {
                        Py::boolean(format!("_js_instanceof({}, _JsMap)", value.code), ATOM)
                    }
                    None => {
                        self.refuse(b.span, "instanceof anything but a compiled or Error class")
                    }
                }
            }
        }
    }

    fn strict_eq(&mut self, left: &Expression<'_>, right: &Expression<'_>, negate: bool) -> Py {
        // J90-P: `typeof x === 'string'` (or 'number', 'boolean', 'undefined', either side, or
        // `!==`): the one type test `_js_typeof` answers that name for, without the name.
        for (side, other) in [(left, right), (right, left)] {
            if let (Expression::UnaryExpression(u), Expression::StringLiteral(name)) =
                (strip_parens(side), strip_parens(other))
                && u.operator == UnaryOperator::Typeof
            {
                let test = match name.value.as_str() {
                    Some("string") => Some("isinstance({}, str)"),
                    Some("boolean") => Some("isinstance({}, bool)"),
                    Some("number") => Some("_js_is_number({})"),
                    Some("undefined") => Some("{} is _JS_UNDEFINED"),
                    _ => None,
                };
                if let Some(test) = test {
                    let value = self.expr(&u.argument);
                    let operand = if test.starts_with('{') {
                        value.at(CMP + 1)
                    } else {
                        value.code.clone()
                    };
                    if negate && test == "{} is _JS_UNDEFINED" {
                        return Py::boolean(format!("{operand} is not _JS_UNDEFINED"), CMP);
                    }
                    let code = test.replace("{}", &operand);
                    return if negate {
                        Py::boolean(format!("not {code}"), NOT)
                    } else if test.starts_with('{') {
                        Py::boolean(code, CMP)
                    } else {
                        Py::boolean(code, ATOM)
                    };
                }
            }
        }
        // J87: comparing a local with null or undefined does not let its value escape.
        let l = if is_nullish_literal(right) {
            self.peek(left)
        } else {
            self.expr(left)
        };
        let r = if is_nullish_literal(left) {
            self.peek(right)
        } else {
            self.expr(right)
        };
        self.strict_eq_parts(l, Some(left), r, right, negate)
    }

    /// `subject === <test>` with the subject already lowered (a `switch` discriminant, J86).
    fn strict_eq_py(&mut self, l: Py, r: Py, right: &Expression<'_>, negate: bool) -> Py {
        self.strict_eq_parts(l, None, r, right, negate)
    }

    fn strict_eq_parts(
        &mut self,
        l: Py,
        left: Option<&Expression<'_>>,
        r: Py,
        right: &Expression<'_>,
        negate: bool,
    ) -> Py {
        // `x === null` / `x === undefined`: identity against the one sentinel.
        for (value, other) in [(&l, Some(right)), (&r, left)] {
            let Some(other) = other else { continue };
            let literal = match strip(other) {
                Expression::NullLiteral(_) => Some("None"),
                Expression::Identifier(id)
                    if id.name == "undefined" && !self.is_local("undefined") =>
                {
                    Some("_JS_UNDEFINED")
                }
                _ => None,
            };
            if let Some(literal) = literal {
                let op = if negate { "is not" } else { "is" };
                return Py::boolean(format!("{} {op} {literal}", value.at(CMP + 1)), CMP);
            }
        }
        // Against a string literal, Python `==` is already exact: it never equates a str with
        // anything that is not a str. Two known numbers compare by value in both languages.
        // J87: two proven bools compare by value in both languages too.
        let exact = l.is_str || r.is_str || (l.is_num && r.is_num) || (l.is_bool && r.is_bool);
        if exact {
            let (l, r) = if l.is_str || r.is_str {
                (l, r)
            } else {
                (js_num(l), js_num(r))
            };
            let op = if negate { "!=" } else { "==" };
            return Py::boolean(format!("{} {op} {}", l.at(CMP + 1), r.at(CMP + 1)), CMP);
        }
        let test = format!("_js_strict_eq({}, {})", l.code, r.code);
        if negate {
            Py::boolean(format!("not {test}"), NOT)
        } else {
            Py::boolean(test, ATOM)
        }
    }

    fn logical(&mut self, l: &LogicalExpression<'_>) -> Py {
        let left = self.expr(&l.left);
        // J90-P: the right side runs only where the left is truthy (`&&`) or falsy (`||`), so it
        // is lowered under what that proves of `const` bindings, as an `if` narrows its branches.
        let depth = self.narrow.len();
        let length_ok = self.length_ok;
        match l.operator {
            LogicalOperator::And => {
                self.length_ok = self.pure_test(&l.right);
                self.narrow_on(&l.left, true);
            }
            LogicalOperator::Or => {
                self.length_ok = false;
                self.narrow_on(&l.left, false);
            }
            LogicalOperator::Coalesce => self.length_ok = false,
        }
        self.open_lambda();
        let right = self.expr(&l.right);
        let binds = self.lambda_binds();
        self.length_ok = length_ok;
        self.narrow.truncate(depth);
        match l.operator {
            LogicalOperator::And | LogicalOperator::Or if left.is_bool && right.is_bool => {
                let (op, prec) = if l.operator == LogicalOperator::And {
                    ("and", AND)
                } else {
                    ("or", OR)
                };
                Py::boolean(
                    format!("{} {op} {}", left.at(prec), right.at(prec + 1)),
                    prec,
                )
            }
            op => {
                let helper = match op {
                    LogicalOperator::And => "_js_and",
                    LogicalOperator::Or => "_js_or",
                    LogicalOperator::Coalesce => "_js_coalesce",
                };
                let code = if right.pure {
                    format!("{helper}_value({}, {})", left.code, right.code)
                } else {
                    let lambda = if binds.is_empty() {
                        "lambda".to_string()
                    } else {
                        format!("lambda {}", binds.join(", "))
                    };
                    format!("{helper}({}, {lambda}: {})", left.code, right.code)
                };
                // The value is one of the two operands (J87: so is what it proves). J91-3
                // (#341): `a ?? b` is `a` only where `a` is neither `null` nor `undefined`, so
                // what `a` is when defined, met with `b`.
                let both = if op == LogicalOperator::Coalesce && !left.top {
                    let defined = left.fact().defined().unwrap_or_default();
                    Py::atom("")
                        .with_fact(Some(&defined))
                        .meet_into(&right, Py::atom(code))
                } else {
                    left.meet_into(&right, Py::atom(code))
                };
                Py {
                    is_bool: false,
                    ..both
                }
            }
        }
    }

    fn unary(&mut self, u: &UnaryExpression<'_>) -> Py {
        match u.operator {
            UnaryOperator::LogicalNot => {
                self.allow_async_read(&u.argument);
                let value = truthy(self.peek(&u.argument));
                Py::boolean(format!("not {}", value.at(NOT)), NOT)
            }
            UnaryOperator::UnaryNegation => {
                // J86: only a non-zero literal is negated in place; anything else may be 0 (whose
                // negation is -0, which only a float holds) or a BigInt, so `_js_neg`.
                if !matches!(strip(&u.argument), Expression::NumericLiteral(n) if n.value != 0.0) {
                    let value = self.expr(&u.argument);
                    let optimistic = value.top;
                    // J103-UX2 (e6): the negation of a proven BigInt is a fresh BigInt (`-1n`), so
                    // a bitwise operator with it takes the BigInt helper (`big_bitwise`).
                    if value.is_bigint && !optimistic {
                        return Py {
                            is_big: true,
                            is_bigint: true,
                            pure: value.pure,
                            ..Py::atom(format!("_js_neg({})", value.code))
                        };
                    }
                    let negated = Py {
                        is_num: value.is_num,
                        is_double: true,
                        pure: value.pure,
                        ..Py::atom(format!("_js_neg({})", value.code))
                    };
                    return if optimistic {
                        negated.with_fact(None)
                    } else {
                        negated
                    };
                }
                // Negating a double is exact, so normalising the operand is enough.
                let value = js_num(self.expr(&u.argument));
                // J91-1: the negation of a non-zero int literal below 2**53 is a safe int.
                let is_int = value.is_int;
                Py {
                    is_num: true,
                    is_double: true,
                    is_int,
                    pure: value.pure,
                    ..Py::new(format!("-{}", value.at(UNARY)), UNARY)
                }
            }
            UnaryOperator::Typeof => {
                let value = self.expr(&u.argument);
                Py {
                    is_str: true,
                    ..Py::atom(format!("_js_typeof({})", value.code))
                }
            }
            // J103-U6 (B4): `~x`, ToInt32 and its complement (`_js_bnot`); a proven BigInt's
            // complement exactly (`_js_big_not`).
            UnaryOperator::BitwiseNot => {
                let value = self.expr(&u.argument);
                if value.top {
                    return Py::atom(format!("_js_bnot({})", value.code)).with_fact(None);
                }
                if value.is_bigint {
                    return Py {
                        is_big: true,
                        is_bigint: true,
                        ..Py::atom(format!("_js_big_not({})", value.code))
                    };
                }
                Py {
                    is_int: true,
                    ..returned(Ret::Num, format!("_js_bnot({})", value.code))
                }
            }
            // J94-8: `delete o[k]` / `delete o.k` (no optional chain): `_js_delete`, the own key of
            // a plain object removed (true, there or not); anything else is outside the subset.
            UnaryOperator::Delete => match strip(&u.argument) {
                Expression::ComputedMemberExpression(m) if !m.optional => {
                    let object = self.expr(&m.object);
                    let key = self.expr(&m.expression);
                    Py::boolean(format!("_js_delete({}, {})", object.code, key.code), ATOM)
                }
                Expression::StaticMemberExpression(m) if !m.optional => {
                    let object = self.expr(&m.object);
                    let key = py_str(m.property.name.as_str());
                    Py::boolean(format!("_js_delete({}, {key})", object.code), ATOM)
                }
                _ => self.refuse(u.span, "delete of anything but a member"),
            },
            other => {
                let construct = format!("operator {}", other.as_str());
                self.refuse(u.span, construct)
            }
        }
    }

    fn args(
        &mut self,
        args: &[Argument<'_>],
        callback: Option<usize>,
        spread_ok: bool,
    ) -> Option<Vec<String>> {
        let lowered = self.args_py(args, callback, spread_ok)?;
        Some(lowered.into_iter().map(|a| a.code).collect())
    }

    /// The arguments lowered, with what each proves (J87). A spread argument's code starts `*`.
    fn args_py(
        &mut self,
        args: &[Argument<'_>],
        callback: Option<usize>,
        spread_ok: bool,
    ) -> Option<Vec<Py>> {
        let spread_list = std::mem::take(&mut self.spread_list);
        let mut out = Vec::new();
        for (i, arg) in args.iter().enumerate() {
            let Some(e) = arg.as_expression() else {
                if let Argument::SpreadElement(spread) = arg
                    && spread_ok
                {
                    // J86: `a.push(...xs)` spreads any iterable, as a Python `*xs` does.
                    let value = self.expr(&spread.argument);
                    if spread_list && !value.is_list {
                        self.refuse(spread.span, "spread of a value not proven an array");
                        return None;
                    }
                    out.push(Py::atom(format!("*{}", value.at(ATOM))));
                    continue;
                }
                self.refuse(arg.span(), "spread argument");
                return None;
            };
            if callback == Some(i) {
                match strip(e) {
                    Expression::ArrowFunctionExpression(a) => out.push(self.callback(a)),
                    // J88-2: a module function by name (`rows.map(dumpsLine)`): called with as
                    // many of the callback's arguments as it declares parameters, as JS binds
                    // them (the rest JS passes are ignored by a function that declares none).
                    Expression::Identifier(id)
                        if !self.is_scoped(id.name.as_str())
                            && self.sigs.contains_key(id.name.as_str())
                            && !self.generator_fns.contains(id.name.as_str()) =>
                    {
                        let n = self.sigs[id.name.as_str()].params.len();
                        let callee = self.resolve(id.name.as_str(), id.span);
                        let args: Vec<String> =
                            (0..n).map(|k| format!("_js_a{k}=_JS_UNDEFINED")).collect();
                        let pass: Vec<String> = (0..n).map(|k| format!("_js_a{k}")).collect();
                        let mut params = args;
                        params.push("*_".to_string());
                        out.push(Py::new(
                            format!(
                                "lambda {}: {}({})",
                                params.join(", "),
                                callee.code,
                                pass.join(", ")
                            ),
                            LAMBDA,
                        ));
                    }
                    other => {
                        self.refuse(
                            other.span(),
                            "callback that is not an inline arrow function",
                        );
                        return None;
                    }
                }
            } else {
                out.push(self.expr(e));
            }
        }
        Some(out)
    }

    /// An inline arrow passed as a callback: a lambda that also swallows the index and array JS
    /// passes after the element. A parameter may be an array pattern of names (J86), read through
    /// the iterator as a declaration's pattern is.
    fn callback(&mut self, a: &ArrowFunctionExpression<'_>) -> Py {
        if a.r#async {
            // J103-UM2: a kept function's async arrow handed to a combinator's `.map` or as a
            // promise handler.
            if self.in_kept() && self.promise_slots.contains(&a.span) {
                return self.async_callback(a);
            }
            let construct = if self.in_kept() {
                KEPT_ASYNC_ARROW_REFUSAL.to_string()
            } else {
                self.keep_hint(ASYNC_ARROW_REFUSAL)
            };
            return self.refuse(a.span, construct);
        }
        let body = match &a.body {
            // J88-2: a block body is a loose nested `def` before the statement (`hoisted_arrow`).
            ArrowFunctionBody::FunctionBody(b) => {
                if self.in_callback > 0 || self.scopes.is_empty() {
                    return self.refuse(b.span, "block-bodied arrow function in a callback");
                }
                return self.hoisted_arrow(a);
            }
            other => other
                .as_expression()
                .expect("an arrow body is a block or an expression"),
        };
        if a.params.rest.is_some() {
            return self.refuse(a.span, "rest parameter");
        }
        let mut params: Vec<String> = Vec::new();
        let mut scope: HashSet<String> = HashSet::new();
        // (argument name, the names it destructures into)
        let mut unpack: Vec<(String, Vec<String>)> = Vec::new();
        for p in &a.params.items {
            if p.initializer.is_some() {
                return self.refuse(p.span, "default parameter in a callback");
            }
            match &p.pattern {
                BindingPattern::BindingIdentifier(id) => {
                    let py = py_name(id.name.as_str(), false, false);
                    self.claim(id.name.as_str(), &py, id.span);
                    scope.insert(id.name.to_string());
                    params.push(py);
                }
                BindingPattern::ArrayPattern(pattern) if pattern.rest.is_none() => {
                    let mut names = Vec::new();
                    for element in &pattern.elements {
                        match element {
                            Some(BindingPattern::BindingIdentifier(id)) => {
                                let py = py_name(id.name.as_str(), false, false);
                                self.claim(id.name.as_str(), &py, id.span);
                                scope.insert(id.name.to_string());
                                names.push(py);
                            }
                            None => names.push("_".to_string()),
                            Some(other) => {
                                return self.refuse(other.span(), "destructuring pattern");
                            }
                        }
                    }
                    let arg = format!("_js_arg{}", self.tmp);
                    self.tmp += 1;
                    params.push(arg.clone());
                    unpack.push((arg, names));
                }
                other => return self.refuse(other.span(), "destructuring parameter"),
            }
        }
        let callback_params: Vec<String> = scope.iter().cloned().collect();
        // J103-U3: a `sort` comparator's parameters are two elements of the receiver.
        let element = self.sort_elem.take().unwrap_or_default();
        self.open_lambda();
        self.push_scope(scope, a.span.start);
        for name in callback_params {
            self.bind(&name, element.clone());
            // J90-P: an expression body cannot assign a parameter (an assignment inside an
            // expression is refused), so each is a `const` there, which a guard may narrow.
            if let Some(key) = self.var_key(&name) {
                self.consts.insert(key);
            }
        }
        // J89-5: an annotated parameter declares its data fields (`(o: Omission) => o.count`), as
        // a function's parameter does (`bind_params`).
        for p in &a.params.items {
            if let BindingPattern::BindingIdentifier(id) = &p.pattern {
                self.declare_annotation(id.name.as_str(), p.type_annotation.as_deref());
            }
        }
        self.rets.push(None);
        self.in_callback += 1;
        let value = self.expr(body);
        self.in_callback -= 1;
        self.rets.pop();
        self.pop_scope();
        let binds = self.lambda_binds();
        let mut code = value.at(TERNARY);
        for (arg, names) in unpack.iter().rev() {
            code = format!(
                "(lambda {}: {code})(*_js_destructure({arg}, {}))",
                names.join(", "),
                names.len()
            );
        }
        // G7-1 (J95-3): a parameter spelled `_` (`rows.map((_, i) => i)`) takes the name the
        // extra arguments are caught in, so they go to `*_js_extra`; Python refuses a repeated
        // parameter name, so `lambda _, i, *_:` would not even import.
        if params.iter().any(|p| p == "_") {
            params.push("*_js_extra".to_string());
        } else {
            params.push("*_".to_string());
        }
        // J93-PF: after `*_`, keyword-only, so no element, index or array reaches them.
        params.extend(binds);
        Py::new(format!("lambda {}: {code}", params.join(", ")), LAMBDA)
    }

    /// J90-P2: an expression that cannot change any array's length or run code that could: names,
    /// literals, member reads (a getter is assumed to have no effect, as the key sorts assume),
    /// `typeof`, `!`, `-`, comparisons, arithmetic, `&&` / `||` / `??`, `?:`, and calls of
    /// `Number.isInteger`, `Number.isNaN` and `Array.isArray` on such expressions.
    fn pure_test(&self, e: &Expression<'_>) -> bool {
        match strip(e) {
            Expression::Identifier(_)
            | Expression::NumericLiteral(_)
            | Expression::StringLiteral(_)
            | Expression::BooleanLiteral(_)
            | Expression::NullLiteral(_) => true,
            Expression::StaticMemberExpression(m) => self.pure_test(&m.object),
            Expression::ComputedMemberExpression(m) => {
                self.pure_test(&m.object) && self.pure_test(&m.expression)
            }
            Expression::UnaryExpression(u) => {
                matches!(
                    u.operator,
                    UnaryOperator::Typeof
                        | UnaryOperator::LogicalNot
                        | UnaryOperator::UnaryNegation
                ) && self.pure_test(&u.argument)
            }
            Expression::BinaryExpression(b) => {
                !matches!(b.operator, BinaryOperator::In | BinaryOperator::Instanceof)
                    && self.pure_test(&b.left)
                    && self.pure_test(&b.right)
            }
            Expression::LogicalExpression(l) => self.pure_test(&l.left) && self.pure_test(&l.right),
            Expression::ConditionalExpression(c) => {
                self.pure_test(&c.test)
                    && self.pure_test(&c.consequent)
                    && self.pure_test(&c.alternate)
            }
            Expression::CallExpression(c) => {
                let known = matches!(strip(&c.callee), Expression::StaticMemberExpression(m)
                    if !m.optional
                        && matches!(strip(&m.object), Expression::Identifier(o)
                            if (o.name == "Number" && matches!(m.property.name.as_str(), "isInteger" | "isNaN"))
                                || (o.name == "Array" && m.property.name == "isArray")));
                known
                    && !self.is_local("Number")
                    && !self.is_local("Array")
                    && !c.optional
                    && c.arguments
                        .iter()
                        .all(|a| a.as_expression().is_some_and(|e| self.pure_test(e)))
            }
            _ => false,
        }
    }

    /// J90-P2: an arrow `(x) => e` whose body a comprehension may hold in place of the lambda
    /// `callback` makes: one plain parameter (no default, no pattern, no rest), an expression body,
    /// and no function in `e` (one could outlive its element, and a comprehension's variable is
    /// one binding for every element, a lambda's parameter one per call).
    fn inlinable_callback(&self, a: &ArrowFunctionExpression<'_>) -> bool {
        let Some(body) = a.body.as_expression() else {
            return false;
        };
        let text = self.text(body.span());
        !a.r#async
            && a.params.rest.is_none()
            && a.params.items.len() == 1
            && a.params.items[0].initializer.is_none()
            && matches!(
                a.params.items[0].pattern,
                BindingPattern::BindingIdentifier(_)
            )
            && !text.contains("=>")
            && !text.contains("function")
            && !text.contains("class")
    }

    /// J90-P2: the parameter's Python name and the body of an `inlinable_callback`, lowered as
    /// `callback` lowers it (the parameter a `const` a guard may narrow). J93-PF: `genexp` when
    /// the body is a generator expression's element (`every`, `some`), whose variable a lambda in
    /// it then binds as a default (`open_lambda`).
    fn inline_callback(
        &mut self,
        a: &ArrowFunctionExpression<'_>,
        genexp: bool,
        element: Fact,
    ) -> (String, Py) {
        let BindingPattern::BindingIdentifier(id) = &a.params.items[0].pattern else {
            unreachable!("inlinable_callback checked a plain parameter")
        };
        let body = a
            .body
            .as_expression()
            .expect("inlinable_callback checked an expression body");
        let py = py_name(id.name.as_str(), false, false);
        self.claim(id.name.as_str(), &py, id.span);
        let mut scope = HashSet::new();
        scope.insert(id.name.to_string());
        self.push_scope(scope, a.span.start);
        if genexp {
            self.genexp_scopes.push(self.scopes.len() - 1);
        }
        // J103-U3: an element of the receiver (`element_param`).
        self.bind(id.name.as_str(), element);
        if let Some(key) = self.var_key(id.name.as_str()) {
            self.consts.insert(key);
        }
        self.declare_annotation(
            id.name.as_str(),
            a.params.items[0].type_annotation.as_deref(),
        );
        self.rets.push(None);
        self.in_callback += 1;
        let value = self.expr(body);
        self.in_callback -= 1;
        self.rets.pop();
        if genexp {
            self.genexp_scopes.pop();
        }
        self.pop_scope();
        (py, value)
    }

    /// J87: a direct call of a module function: its typed body when every guarded parameter's
    /// argument is proven, else its guarded entry (which the call makes it need). The result
    /// carries what the body (or both bodies) proved of its returns.
    fn module_call(&mut self, name: &str, sig: &Sig, c: &CallExpression<'_>) -> Py {
        let Some(args) = self.args_py(&c.arguments, None, false) else {
            return Py::atom("None");
        };
        let codes: Vec<String> = args.iter().map(|a| a.code.clone()).collect();
        let proven = sig.params.iter().enumerate().all(|(i, need)| match need {
            None => true,
            Some(need) => args.get(i).is_some_and(|a| a.fact().covers(need)),
        });
        let ret = |typed: bool| Key::Ret {
            name: name.to_string(),
            typed,
        };
        if self.ctx.rebound.contains(&sig.py) {
            // G8-2: the name, read at call time, and nothing proven of its answer (a `None` fact
            // is the fixpoint's optimistic top, so the atom carries no fact at all).
            if sig.typed() {
                self.observed.wrapped.insert(name.to_string());
            }
            return Py::atom(format!("{}({})", sig.py, codes.join(", ")));
        }
        let (callee, fact) = if !sig.typed() {
            (sig.py.clone(), self.lookup(&ret(false)))
        } else if proven {
            let callee = if self.is_wrapped(name) {
                sig.typed_py.clone()
            } else {
                sig.py.clone()
            };
            (callee, self.lookup(&ret(true)))
        } else {
            self.observed.wrapped.insert(name.to_string());
            let typed = self.lookup(&ret(true));
            let untyped = self.lookup(&ret(false));
            let fact = match (typed, untyped) {
                (Some(a), Some(b)) => Some(a.meet(&b)),
                (Some(only), None) | (None, Some(only)) => Some(only),
                (None, None) => None,
            };
            (sig.py.clone(), fact)
        };
        // J87-3: what the call proves is what every return of the body proved (the fixpoint's
        // return facts); the `: boolean` annotation the J85 rule trusted is not proof.
        Py::atom(format!("{callee}({})", codes.join(", "))).with_fact(fact.as_ref())
    }

    /// J87: a builtin method on a receiver PROVEN to be a list, a string or a regex, lowered to the
    /// helper (or Python operation) that answers as the general one does for that receiver. None
    /// when no fast path covers the call; the caller lowers it the general way.
    fn fast_method(
        &mut self,
        method: &str,
        receiver: &Py,
        args: &[Py],
        as_statement: bool,
        call: &CallExpression<'_>,
        object: &Expression<'_>,
    ) -> Option<Py> {
        let spread = args.iter().any(|a| a.code.starts_with('*'));
        if spread {
            return None;
        }
        let all = |extra: &[Py]| -> String {
            let mut codes = vec![receiver.code.clone()];
            codes.extend(extra.iter().map(|a| a.code.clone()));
            codes.join(", ")
        };
        let one_str = args.len() == 1 && args[0].is_str;
        match method {
            "push" if receiver.is_list && !args.is_empty() => {
                if as_statement && args.len() == 1 {
                    // The new length is discarded, so appending is the whole effect.
                    return Some(Py::atom(format!(
                        "{}.append({})",
                        receiver.at(ATOM),
                        args[0].code
                    )));
                }
                if as_statement {
                    // J90-PF: several items: `_js_m_push`'s own `extend` of them, in order (the
                    // receiver is read first, then each item, as JS reads them).
                    let items: Vec<String> = args.iter().map(|a| a.code.clone()).collect();
                    return Some(Py::atom(format!(
                        "{}.extend(({},))",
                        receiver.at(ATOM),
                        items.join(", ")
                    )));
                }
                // J91-1: a list's push answers its new length, an index (`len_idx`).
                Some(len_idx(returned(
                    Ret::Num,
                    format!("_js_m_push({})", all(args)),
                )))
            }
            "includes" if receiver.is_list && one_str && (receiver.pure || args[0].pure) => {
                // SameValueZero against a `str` holds for an equal `str` element and nothing else,
                // which is what `in` tests (no runtime value but a `str` compares equal to one).
                Some(Py::boolean(
                    format!("{} in {}", args[0].at(CMP + 1), receiver.at(CMP + 1)),
                    CMP,
                ))
            }
            "includes" if receiver.is_str && one_str => Some(returned(
                Ret::Bool,
                format!("_js_str_includes({})", all(args)),
            )),
            // J87: a hoisted UTF-16 view answers an ASCII literal needle without a lookup.
            // The helpers take any position (and any slice bound) the general way, so only the
            // receiver (and the needle) need the proof.
            "indexOf"
                if receiver.is_str
                    && !args.is_empty()
                    && args.len() <= 2
                    && matches!(call.arguments.first().and_then(|a| a.as_expression()).map(strip),
                        Some(Expression::StringLiteral(l)) if l.value.as_str().is_some_and(str::is_ascii))
                    && let Some(units) = self.units_of(object, true) =>
            {
                let mut codes = vec![units];
                codes.extend(args.iter().map(|a| a.code.clone()));
                Some(returned(
                    Ret::Num,
                    format!("_js_units_index_of({})", codes.join(", ")),
                ))
            }
            "slice"
                if receiver.is_str
                    && args.len() <= 2
                    && let Some(units) = self.units_of(object, true) =>
            {
                let mut codes = vec![units];
                codes.extend(args.iter().map(|a| a.code.clone()));
                Some(returned(
                    Ret::Str,
                    format!("_js_units_slice({})", codes.join(", ")),
                ))
            }
            "join" if receiver.is_list && args.len() <= 1 && args.iter().all(|a| a.is_str) => {
                let separator = args.first().map_or("\",\"".to_string(), |a| a.code.clone());
                Some(returned(
                    Ret::Str,
                    format!("_js_list_join({}, {separator})", receiver.code),
                ))
            }
            "exec" if receiver.is_regex && one_str => {
                Some(returned(Ret::Match, format!("_js_re_exec({})", all(args))))
            }
            // J94-4P: `s.replace(/^[C]+/, '')` / `s.replace(/[C]+$/, '')`, `s` a proven `str`, no
            // flag, `C` a class of ASCII characters listed one by one (`strip_class`): the run of
            // them that starts (ends) the string removed, which is `str.lstrip(C)` (`rstrip`). `C`
            // is ASCII, so each unit it matches is its own code point, and taking units off an end
            // leaves no new surrogate pair, so the answer is canonical as it stands.
            //
            // J94-7P (G6-16): the pattern read through a module `const` bound to the literal
            // (`regex_consts`, not exported, the name not shadowed; `replace` resets or ignores
            // `lastIndex`, so the shared object answers as a fresh literal would), and the
            // alternation `^[C]+|[C]+$` with the `g` flag, the same class on both sides, is
            // `str.strip(C)`: the first branch takes the leading run, the second the trailing run
            // (the leftmost position whose rest is all `C`), and a string all of `C` is taken
            // whole by the first.
            "replace"
                if receiver.is_str
                    && args.len() == 2
                    && let Some((pattern, global)) = self.regex_pattern(call.arguments.first())
                    && matches!(call.arguments.get(1).and_then(|a| a.as_expression()).map(strip),
                        Some(Expression::StringLiteral(l)) if l.value.is_empty())
                    && let Some((side, chars)) = strip_class(pattern.as_str(), global) =>
            {
                Some(returned(
                    Ret::Str,
                    format!("{}.{side}({})", receiver.at(ATOM), py_str(&chars)),
                ))
            }
            "replace"
                if receiver.is_str
                    && args.len() == 2
                    && args[0].is_regex
                    && matches!(call.arguments.get(1).and_then(|a| a.as_expression()).map(strip),
                        Some(Expression::StringLiteral(l))
                            if l.value.as_str().is_some_and(|v| !v.contains(['$', '\\']))) =>
            {
                Some(returned(Ret::Str, format!("_js_re_replace({})", all(args))))
            }
            // J90-PF: `s.endsWith(lit)` / `s.startsWith(lit)`, `lit` an ASCII string literal and
            // the one argument: Python's own `endswith` / `startswith` on a `str` (an ASCII unit
            // is its own code point, and no surrogate unit equals one, so comparing the last or
            // first code units is comparing those code points), else the helper. A receiver that
            // is not a proven `str` must be a name, read twice.
            "endsWith" | "startsWith"
                if args.len() == 1
                    && matches!(call.arguments.first().and_then(|a| a.as_expression()).map(strip),
                        Some(Expression::StringLiteral(l)) if l.value.as_str().is_some_and(str::is_ascii))
                    && (receiver.is_str || is_name(&receiver.code)) =>
            {
                let py = if method == "endsWith" {
                    "endswith"
                } else {
                    "startswith"
                };
                let lit = &args[0].code;
                if receiver.is_str {
                    Some(Py::boolean(
                        format!("{}.{py}({lit})", receiver.at(ATOM)),
                        ATOM,
                    ))
                } else {
                    let r = &receiver.code;
                    Some(Py::boolean(
                        format!(
                            "({r}.{py}({lit}) if type({r}) is str else _js_m_{method}({r}, {lit}))"
                        ),
                        ATOM,
                    ))
                }
            }
            // J94-4P: `n.toString(R)`, `n` a proven index (an int in `[0, 2**52]`) and `R` the
            // literal 2, 8, 10 or 16: Python's `format` of the int in that base, lower-case and
            // unprefixed, the digits `Number.prototype.toString(R)` writes for a whole number
            // (`_js_int_to_radix`'s own answer for one).
            "toString"
                if receiver.is_idx
                    && !receiver.top
                    && args.len() == 1
                    && let Some(Expression::NumericLiteral(n)) = call
                        .arguments
                        .first()
                        .and_then(|a| a.as_expression())
                        .map(strip)
                    && let Some(spec) = match n.value {
                        2.0 => Some("b"),
                        8.0 => Some("o"),
                        10.0 => Some("d"),
                        16.0 => Some("x"),
                        _ => None,
                    } =>
            {
                Some(returned(
                    Ret::Str,
                    format!("format({}, \"{spec}\")", receiver.code),
                ))
            }
            // J94-3P: `ch.codePointAt(0)`, `ch` the `const` of a for-of over a proven `str`
            // (`code_points`): one code point, which `codePointAt(0)` answers in JS whether it
            // is one UTF-16 unit or two. `ord(ch)`, an int in [0, 0x10FFFF] (an index).
            "codePointAt"
                if args.len() == 1
                    && matches!(call.arguments.first().and_then(|a| a.as_expression()).map(strip),
                        Some(Expression::NumericLiteral(n)) if n.value == 0.0)
                    && matches!(strip_parens(object), Expression::Identifier(id)
                        if self.var_key(id.name.as_str()).is_some_and(|k| self.code_points.contains(&k))) =>
            {
                Some(len_idx(returned(
                    Ret::Num,
                    format!("ord({})", receiver.code),
                )))
            }
            // J94-3P: `s.codePointAt(0)`, `s` a proven `str` held in a name (read twice): a
            // one-code-point `s` (each for-of element of a string) is its own code point, which
            // `codePointAt(0)` answers in JS for every such `s` (an astral one, two units, is its
            // pair combined; a lone surrogate, one unit, is that unit). Any other `s` (empty, or
            // longer) goes to the helper, as before.
            "codePointAt"
                if receiver.is_str
                    && is_name(&receiver.code)
                    && args.len() == 1
                    && matches!(call.arguments.first().and_then(|a| a.as_expression()).map(strip),
                        Some(Expression::NumericLiteral(n)) if n.value == 0.0) =>
            {
                let r = &receiver.code;
                Some(Py::atom(format!(
                    "(ord({r}) if len({r}) == 1 else _js_m_codePointAt({r}, 0))"
                )))
            }
            "startsWith" if receiver.is_str && one_str => Some(returned(
                Ret::Bool,
                format!("_js_str_starts_with({})", all(args)),
            )),
            "indexOf"
                if receiver.is_str && !args.is_empty() && args.len() <= 2 && args[0].is_str =>
            {
                Some(returned(
                    Ret::Num,
                    format!("_js_str_index_of({})", all(args)),
                ))
            }
            "slice" if receiver.is_str && args.len() <= 2 => {
                Some(returned(Ret::Str, format!("_js_str_slice({})", all(args))))
            }
            // J103-UX2 (row c): a proven `str` that is a name and ASCII is its own code units
            // (`_js_code_units`' own answer for it), read without the call.
            "test" if receiver.is_regex && one_str && !args[0].top && is_name(&args[0].code) => {
                let s = &args[0].code;
                Some(Py::boolean(
                    format!(
                        "{}.search(({s} if {s}.isascii() else _js_code_units({s}))) is not None",
                        receiver.at(ATOM)
                    ),
                    CMP,
                ))
            }
            "test" if receiver.is_regex && one_str => Some(Py::boolean(
                format!(
                    "{}.search(_js_code_units({})) is not None",
                    receiver.at(ATOM),
                    args[0].code
                ),
                CMP,
            )),
            _ => None,
        }
    }

    /// J103-C1: calling `callee` is an async call: a module-level async function or Promise
    /// adapter not shadowed, a binding annotated with a function type answering a `Promise`, a
    /// Promise adapter of a namespace-imported module, or a member any compiled module declares
    /// async (`ModuleCtx::async_members`, by name whatever the receiver: the subset has no type
    /// checker to tell receivers apart, so a same-named member elsewhere is checked too).
    fn is_async_callee(&self, callee: &Expression<'_>) -> bool {
        match strip(callee) {
            Expression::Identifier(id) => {
                let name = id.name.as_str();
                if self.async_locals.contains(name) {
                    return true;
                }
                // J103-UM2: an async arrow a kept function holds in a const.
                if self.kept_locals.contains(name) && self.is_scoped(name) {
                    return true;
                }
                if self.is_scoped(name) {
                    return false;
                }
                self.async_fns.contains(name)
                    || (!self.globals.contains_key(name)
                        && self.ctx.adapters.global(name).is_some_and(|a| a.promise))
            }
            Expression::StaticMemberExpression(m) => {
                let name = m.property.name.as_str();
                if let Expression::Identifier(ns) = strip(&m.object)
                    && !self.is_scoped(ns.name.as_str())
                    && let Some(module) = self.namespaces.get(ns.name.as_str())
                    && self
                        .ctx
                        .adapters
                        .import(module, name)
                        .is_some_and(|a| a.promise)
                {
                    return true;
                }
                (self.ctx.async_members.contains(name)
                    && !self.declared_sync(&m.object, name, false)
                    // J103-U5 (row 5): a receiver declared a nominal class whose `name` is sync.
                    && !self.sync_receiver(&m.object, name))
                    // J103-UM4: a kept method (an adapter class's too).
                    || !matches!(self.method_dispatch(m), Dispatch::Plain)
            }
            _ => false,
        }
    }

    /// J103-UM1: calling `callee` runs a kept function: a name of `kept_callees` not shadowed, or
    /// a kept adapter of a namespace-imported module.
    fn is_kept_callee(&self, callee: &Expression<'_>) -> bool {
        match strip(callee) {
            Expression::Identifier(id) => {
                let name = id.name.as_str();
                // J103-UM2: an async arrow a kept function holds in a const.
                if self.kept_locals.contains(name) && self.is_scoped(name) {
                    return true;
                }
                !self.is_scoped(name) && self.kept_callees.contains(name)
            }
            Expression::StaticMemberExpression(m) => {
                if let Expression::Identifier(ns) = strip(&m.object)
                    && !self.is_scoped(ns.name.as_str())
                    && let Some(module) = self.namespaces.get(ns.name.as_str())
                {
                    return self
                        .ctx
                        .kept_adapters
                        .contains(&(module.clone(), m.property.name.to_string()));
                }
                // J103-UM4: a method every implementation of which is kept.
                matches!(self.method_dispatch(m), Dispatch::Kept)
            }
            _ => false,
        }
    }

    /// J103-UM4: how `m(...)` dispatches. The implementations that may answer it: on `this`, the
    /// class's own (or its base's) and its subclasses'; on a receiver TypeScript declares a
    /// NOMINAL class (J103-U5's `sync_receiver`), those classes' and their subclasses'; on any
    /// other receiver (an interface, a union, an alias, anything undeclared: TypeScript is
    /// structural, so any class with such a method may stand there) every class of the call and of
    /// the adapter rows that declares `name` as a method outside calls may reach (not `private`).
    fn method_dispatch(&self, m: &StaticMemberExpression<'_>) -> Dispatch {
        let name = m.property.name.as_str();
        if !self.ctx.kept_methods.iter().any(|(_, n)| n == name) {
            return Dispatch::Plain;
        }
        if let Expression::Identifier(ns) = strip(&m.object)
            && !self.is_scoped(ns.name.as_str())
            && self.namespaces.contains_key(ns.name.as_str())
        {
            return Dispatch::Plain;
        }
        let declares = |key: &str| {
            self.ctx
                .class_infos
                .get(key)
                .is_some_and(|i| i.async_methods.contains(name) || i.sync_methods.contains(name))
        };
        let mut by_name = false;
        let roots: Vec<String> = if matches!(strip(&m.object), Expression::ThisExpression(_)) {
            match &self.cur_class {
                Some(key) => vec![key.clone()],
                None => return Dispatch::Plain,
            }
        } else {
            match self.decl_of(&m.object).classes {
                Some(classes)
                    if !classes.is_empty()
                        && classes
                            .iter()
                            .all(|k| self.ctx.class_infos.get(k).is_some_and(|i| i.nominal)) =>
                {
                    classes.into_iter().collect()
                }
                _ => {
                    by_name = true;
                    self.ctx
                        .class_infos
                        .iter()
                        .filter(|(k, i)| declares(k) && !i.private_methods.contains(name))
                        .map(|(k, _)| k.clone())
                        .collect()
                }
            }
        };
        // Every subclass of a root, by base name, directly or not.
        let mut candidates: BTreeSet<String> = roots.into_iter().collect();
        loop {
            let before = candidates.len();
            let names: BTreeSet<String> = candidates
                .iter()
                .filter_map(|k| k.rsplit('#').next().map(str::to_string))
                .collect();
            for (key, info) in &self.ctx.class_infos {
                if info.base.as_ref().is_some_and(|b| names.contains(b)) {
                    candidates.insert(key.clone());
                }
            }
            if candidates.len() == before {
                break;
            }
        }
        // Each candidate answers with its own method, else its nearest base's that declares it.
        let mut implementations: BTreeSet<String> = BTreeSet::new();
        for key in &candidates {
            let mut at = vec![key.clone()];
            let mut seen: HashSet<String> = HashSet::new();
            while let Some(k) = at.pop() {
                if !seen.insert(k.clone()) {
                    continue;
                }
                if declares(&k) {
                    implementations.insert(k);
                    continue;
                }
                if let Some(base) = self.ctx.class_infos.get(&k).and_then(|i| i.base.clone()) {
                    at.extend(
                        self.ctx
                            .class_infos
                            .keys()
                            .filter(|o| o.rsplit('#').next() == Some(base.as_str()))
                            .cloned(),
                    );
                }
            }
        }
        // An adapter class row's methods count whether or not its module could be read (a kept
        // row's class too): on a receiver of no declared type, by the names its row lists.
        if !matches!(strip(&m.object), Expression::ThisExpression(_)) && by_name {
            for row in &self.ctx.adapters.rows {
                if let AdapterKind::Class(methods) | AdapterKind::ImportedClass(methods) = &row.kind
                    && methods.iter().any(|x| x == name)
                {
                    implementations.insert(format!(
                        "{}#{}",
                        row.module.as_deref().unwrap_or(""),
                        row.name
                    ));
                }
            }
            implementations.extend(
                self.ctx
                    .kept_methods
                    .iter()
                    .filter(|(_, n)| n == name)
                    .map(|(k, _)| k.clone()),
            );
        }
        let kept = |k: &String| {
            self.ctx
                .kept_methods
                .contains(&(k.clone(), name.to_string()))
        };
        let others: Vec<&String> = implementations.iter().filter(|k| !kept(k)).collect();
        if others.len() == implementations.len() {
            return Dispatch::Plain;
        }
        if others.is_empty() {
            return Dispatch::Kept;
        }
        let adapter = others.iter().any(|k| {
            let module = k.rsplit_once('#').map_or("", |(m, _)| m);
            !self.ctx.modules.contains_key(module)
        });
        Dispatch::Mixed(if adapter {
            format!(
                "call of method .{name} that an adapter class answers with no async_kept row while another class keeps it (its Python method is a def: give it the row, and an async def in the adapter module)"
            )
        } else {
            format!(
                "call of async method .{name} that some classes keep and others do not (any of them may be the receiver here: give every implementation an async_kept row, or none)"
            )
        })
    }

    /// J103-UM4: `m` reads a held field (`ModuleCtx::held_fields`): allowed on `this` in a kept
    /// method of a class that holds it, refused anywhere else.
    fn held_read(&mut self, m: &StaticMemberExpression<'_>) -> Option<Py> {
        let holders = self.ctx.held_fields.get(m.property.name.as_str())?;
        let ok = self.in_kept_method
            && matches!(strip(&m.object), Expression::ThisExpression(_))
            && self.cur_class.as_ref().is_some_and(|k| holders.contains(k));
        if ok {
            None
        } else {
            Some(self.refuse(m.span, HELD_FIELD_REFUSAL))
        }
    }

    /// J103-UM4: the Python name of the method `name` of the class being lowered: a kept method
    /// declared `private` is `_js_kept_<name>` (no Python public name becomes async).
    fn method_py(&self, name: &str) -> String {
        match &self.cur_class {
            Some(key)
                if self
                    .ctx
                    .private_kept
                    .contains(&(key.clone(), name.to_string()))
                    || self
                        .ctx
                        .public_kept
                        .contains_key(&(key.clone(), name.to_string())) =>
            {
                kept_py_name(name)
            }
            _ => name.to_string(),
        }
    }

    /// J103-UM5: some class of the call emits its kept method `name` under the private name
    /// (a public method of an exported class): a kept call of `.name` goes through
    /// `_js_invoke_kept`, which finds the body under either name on the receiver's class.
    fn kept_by_private_name(&self, name: &str) -> bool {
        self.ctx.public_kept.keys().any(|(_, n)| n == name)
    }

    /// J103-UM4: the class key (`<module>#<Class>`) of a class name in scope here.
    fn class_key(&self, name: &str) -> Option<String> {
        if self.is_scoped(name) {
            return None;
        }
        if let Some((module, exported)) = self.imported_from.get(name) {
            return Some(format!("{module}#{exported}"));
        }
        self.classes
            .contains_key(name)
            .then(|| format!("{}#{name}", self.ctx.path))
    }

    /// J103-UM2: lexically inside a kept function (its body, or a callback nested in it).
    fn in_kept(&self) -> bool {
        matches!(self.async_fn, Some((AsyncMode::Kept, ..)))
    }

    /// J103-UM2: the body being lowered uses a concurrent form: observed for the fixpoint, and it
    /// needs an event loop.
    fn note_concurrent(&mut self) {
        if let Some((f, _)) = &self.cur_fn {
            self.observed.concurrent.insert(f.clone());
        }
        if let Some((_, _, _, n)) = &mut self.async_fn {
            *n += 1;
        }
    }

    /// J103-UM2: the module function being lowered calls the module's kept function `callee`.
    fn note_kept_edge(&mut self, callee: &Expression<'_>) {
        // J103-UM4: a kept method runs work at once (`in_kept_method`), so does a kept body that
        // awaits one.
        if matches!(strip(callee), Expression::StaticMemberExpression(_)) && self.in_kept() {
            self.note_concurrent();
            return;
        }
        // J103-UM5: a kept export of another module runs work at once (as a kept method), so
        // does a kept body that awaits one.
        if let Expression::Identifier(id) = strip(callee)
            && !self.is_scoped(id.name.as_str())
            && self.kept_imports.contains_key(id.name.as_str())
            && self.in_kept()
        {
            self.note_concurrent();
            return;
        }
        if let Expression::Identifier(id) = strip(callee)
            && !self.is_scoped(id.name.as_str())
            && self.ctx.kept_fns.contains(id.name.as_str())
            && let Some((f, _)) = &self.cur_fn
        {
            self.observed
                .kept_edges
                .insert((f.clone(), id.name.to_string()));
        }
    }

    /// J103-UM2: a concurrent form refused in an async function with no kept row names the row
    /// that would run it at once.
    fn keep_hint(&self, base: &str) -> String {
        match (&self.cur_fn, self.async_fn) {
            (Some((f, true)), None | Some((AsyncMode::Boundary, ..))) => format!(
                "{base}; to run work at once, give {f} and the async functions it starts async_kept rows"
            ),
            _ => base.to_string(),
        }
    }

    /// J103-UM2: `e` answers a promise in a kept function: a kept call, a promise held in a
    /// `const`, `Promise.all` / `allSettled` / `race` / `any`, or a `.then` / `.catch` /
    /// `.finally` chain on one.
    fn is_promise_expr(&self, e: &Expression<'_>) -> bool {
        match strip(e) {
            Expression::CallExpression(c) => {
                if self.is_kept_callee(&c.callee) {
                    return true;
                }
                let Expression::StaticMemberExpression(m) = strip(&c.callee) else {
                    return false;
                };
                let name = m.property.name.as_str();
                if matches!(strip(&m.object), Expression::Identifier(id) if id.name == "Promise" && !self.is_local("Promise"))
                {
                    return matches!(name, "all" | "allSettled" | "race" | "any");
                }
                matches!(name, "then" | "catch" | "finally") && self.is_promise_expr(&m.object)
            }
            Expression::Identifier(id) => {
                self.promise_locals.contains(id.name.as_str()) && self.is_scoped(id.name.as_str())
            }
            _ => false,
        }
    }

    /// J103-UM2: calling `callee` runs an erased async function of this module whose body holds
    /// no `await` (nor a crossing): it settles at the call on Node as in Python.
    fn erased_quiet(&self, callee: &Expression<'_>) -> bool {
        let Expression::Identifier(id) = strip(callee) else {
            return false;
        };
        let name = id.name.as_str();
        !self.is_scoped(name)
            && self.sigs.contains_key(name)
            && !self.ctx.boundary_fns.contains(name)
            && !self.assume.awaiting.contains(name)
    }

    /// J103-UM2: `await e` in a kept function that runs work at once: `(await _js_await(e))`, one
    /// loop turn after `e` settles as in JS; a kept call awaited at once is started first.
    fn concurrent_await(&mut self, a: &AwaitExpression<'_>) -> Py {
        let open = match self.async_fn {
            Some((_, _, open, _)) => open,
            None => 0,
        };
        if self.lambda_caps.len() > open {
            return self.refuse(a.span, CONCURRENT_IN_LAMBDA_REFUSAL);
        }
        let operand = strip(&a.argument);
        let mut kept = false;
        let mut binding = false;
        if let Expression::CallExpression(c) = operand
            && self.is_async_callee(&c.callee)
        {
            kept = self.is_kept_callee(&c.callee);
            binding = !kept && self.is_promise_binding(&c.callee);
            if !kept && !binding && !self.erased_quiet(&c.callee) {
                return self.refuse(a.span, CONCURRENT_ERASED_AWAIT_REFUSAL);
            }
        }
        let saved = self.awaited_call.take();
        if let Expression::CallExpression(c) = operand {
            self.awaited_call = Some(c.span);
            if kept {
                self.note_kept_edge(&c.callee);
            }
        }
        let value = self.expr(&a.argument);
        self.awaited_call = saved;
        self.unobserved_before(a.span);
        if let Some((_, _, _, n)) = &mut self.async_fn {
            *n += 1;
        }
        // J103-UM3: a Promise-callable binding may hold an `async def` (a host's, or one held for
        // a host callback) or a sync function a boundary's caller handed in: its call is started
        // when it answers a coroutine and awaited either way.
        let code = if kept {
            format!("_js_start({})", value.code)
        } else if binding {
            format!("_js_started({})", value.code)
        } else {
            value.code
        };
        Py::atom(format!("(await _js_await({code}))"))
    }

    /// J103-UM2: the function waits or leaves at `span`: every promise held in a const must have
    /// been observed in its own block by now.
    fn unobserved_before(&mut self, span: Span) {
        if !self.unconsumed.is_empty() {
            self.unconsumed.clear();
            self.refuse(span, PROMISE_LOCAL_LATE_REFUSAL);
        }
    }

    /// J103-UM2: a promise held in a const observed here: it counts only in the block that
    /// declares it and outside any lambda (a branch, a loop or a handler may not run).
    fn consume_local(&mut self, name: &str) {
        let open = match self.async_fn {
            Some((_, _, open, _)) => open,
            None => 0,
        };
        if self.lambda_caps.len() > open {
            return;
        }
        let indent = self.cur_indent;
        self.unconsumed
            .retain(|(n, at, _)| !(n == name && *at == indent));
    }

    /// J103-UM2: the end of a kept body: a promise held in a const and not observed.
    fn unobserved_at_end(&mut self) {
        if let Some((_, _, span)) = self.unconsumed.first().cloned() {
            self.unconsumed.clear();
            self.refuse(span, PROMISE_LOCAL_LATE_REFUSAL);
        }
    }

    /// J103-UM2: `Promise.all` / `allSettled` / `race` (`any` refused) in a kept function, over
    /// an array literal (its members observed) or, for `all` / `allSettled`, the `.map` of a
    /// receiver with an inline arrow (its answers observed): `_js_promise_all(...)` and kin.
    fn combinator(&mut self, c: &CallExpression<'_>, name: &str) -> Py {
        self.note_concurrent();
        if name == "any" {
            return self.refuse(c.span, PROMISE_ANY_REFUSAL);
        }
        if !self.promise_slots.contains(&c.span) {
            return self.refuse(c.span, PROMISE_UNOBSERVED_REFUSAL);
        }
        let helper = match name {
            "all" => "_js_promise_all",
            "allSettled" => "_js_promise_all_settled",
            _ => "_js_promise_race",
        };
        let shape = if name == "race" {
            PROMISE_RACE_REFUSAL.to_string()
        } else {
            format!(
                "Promise.{name} over anything but an array literal or the .map of one with an inline arrow"
            )
        };
        let arg = match c.arguments.as_slice() {
            [arg] => arg.as_expression(),
            _ => None,
        };
        let Some(arg) = arg else {
            return self.refuse(c.span, shape);
        };
        match strip(arg) {
            Expression::ArrayExpression(array) => {
                if name == "race" && array.elements.is_empty() {
                    return self.refuse(c.span, shape);
                }
                for element in &array.elements {
                    if let Some(e) = element.as_expression() {
                        self.promise_slots.insert(strip(e).span());
                    }
                }
            }
            Expression::CallExpression(map) if name != "race" => {
                let arrow = match (strip(&map.callee), map.arguments.as_slice()) {
                    (Expression::StaticMemberExpression(m), [only]) if m.property.name == "map" => {
                        match only.as_expression().map(strip) {
                            Some(Expression::ArrowFunctionExpression(a)) => Some(a),
                            _ => None,
                        }
                    }
                    _ => None,
                };
                let Some(arrow) = arrow else {
                    return self.refuse(c.span, shape);
                };
                if arrow.r#async {
                    self.promise_slots.insert(arrow.span);
                } else if let Some(body) = arrow.body.as_expression() {
                    self.promise_slots.insert(strip(body).span());
                }
            }
            _ => return self.refuse(c.span, shape),
        }
        let members = self.expr(arg);
        Py::atom(format!("{helper}({})", members.code))
    }

    /// J103-UM2: `p.then(f, g)`, `p.catch(g)`, `p.finally(h)` on a promise of a kept function:
    /// `_js_then(p, f, g)` / `_js_then(p, None, g)` / `_js_finally(p, h)`, each handler an inline
    /// arrow (an async one an `async def`, started where JS calls it), `then`'s first `undefined`.
    fn promise_method(
        &mut self,
        c: &CallExpression<'_>,
        m: &StaticMemberExpression<'_>,
        name: &str,
    ) -> Py {
        self.note_concurrent();
        if !self.promise_slots.contains(&c.span) {
            return self.refuse(c.span, PROMISE_UNOBSERVED_REFUSAL);
        }
        let arity = if name == "then" { 1..=2 } else { 1..=1 };
        if !arity.contains(&c.arguments.len()) {
            let construct = format!(
                "promise method .{name} with {} arguments",
                c.arguments.len()
            );
            return self.refuse(c.span, construct);
        }
        self.promise_slots.insert(strip(&m.object).span());
        let receiver = self.expr(&m.object);
        let mut handlers = Vec::new();
        for (at, arg) in c.arguments.iter().enumerate() {
            match arg.as_expression().map(strip) {
                Some(Expression::ArrowFunctionExpression(a)) => {
                    if a.r#async {
                        self.promise_slots.insert(a.span);
                    } else if let Some(body) = a.body.as_expression() {
                        self.promise_slots.insert(strip(body).span());
                    }
                    handlers.push(self.callback(a).code);
                }
                Some(Expression::Identifier(id))
                    if id.name == "undefined" && at == 0 && name == "then" =>
                {
                    handlers.push("None".to_string());
                }
                _ => {
                    let construct =
                        format!("promise method .{name} handler that is not an inline arrow");
                    return self.refuse(arg.span(), construct);
                }
            }
        }
        let code = match (name, handlers.as_slice()) {
            ("then", [f]) => format!("_js_then({}, {f}, None)", receiver.code),
            ("then", [f, g]) => format!("_js_then({}, {f}, {g})", receiver.code),
            ("catch", [g]) => format!("_js_then({}, None, {g})", receiver.code),
            (_, [h]) => format!("_js_finally({}, {h})", receiver.code),
            _ => unreachable!("the arity was checked"),
        };
        Py::atom(code)
    }

    /// J103-UM2: an async arrow a kept function hands to a combinator's `.map` or as a promise
    /// handler: a nested `async def` before the statement, called through a lambda that starts it
    /// at once (JS runs it to its first `await` where it is called).
    fn async_callback(&mut self, a: &ArrowFunctionExpression<'_>) -> Py {
        if self.in_callback > 0 || self.scopes.is_empty() {
            return self.refuse(a.span, KEPT_ASYNC_ARROW_REFUSAL);
        }
        self.note_concurrent();
        let name = format!("_js_fn{}", self.tmp);
        self.tmp += 1;
        let mut lines = Vec::new();
        let indent = self.cur_indent;
        self.nested_def_with(&name, a, indent, &mut lines, true);
        self.pre.extend(lines);
        Py::new(format!("lambda *_js_a: _js_start({name}(*_js_a))"), LAMBDA)
    }

    /// J103-UM3: the host-callback parameters of a registration adapter `callee` (an imported name,
    /// or a member of a namespace import).
    fn callback_params_of(&self, callee: &Expression<'_>) -> Option<BTreeSet<usize>> {
        match strip(callee) {
            Expression::Identifier(id) if !self.is_scoped(id.name.as_str()) => {
                self.callback_locals.get(id.name.as_str()).cloned()
            }
            Expression::StaticMemberExpression(m) => {
                let Expression::Identifier(ns) = strip(&m.object) else {
                    return None;
                };
                if self.is_scoped(ns.name.as_str()) {
                    return None;
                }
                let module = self.namespaces.get(ns.name.as_str())?;
                self.ctx
                    .callback_adapters
                    .get(&(module.clone(), m.property.name.to_string()))
                    .cloned()
            }
            _ => None,
        }
    }

    /// J103-UM3: a registration adapter's arguments: each host-callback parameter takes an async
    /// arrow, an async arrow a `const` holds for one, or a kept function (`callback_slots`); an
    /// async arrow at any other parameter is refused where it is lowered (`wrong_slots`).
    fn callback_args(&mut self, params: &BTreeSet<usize>, args: &[Argument<'_>]) {
        for (i, arg) in args.iter().enumerate() {
            let Some(e) = arg.as_expression() else {
                continue;
            };
            let e = strip(e);
            if params.contains(&i) {
                let ok = match e {
                    Expression::ArrowFunctionExpression(a) => a.r#async,
                    Expression::Identifier(id) => {
                        let name = id.name.as_str();
                        if self.is_scoped(name) {
                            self.host_arrows.contains(name)
                        } else {
                            self.ctx.kept_fns.contains(name)
                        }
                    }
                    _ => false,
                };
                if !ok {
                    self.refuse(e.span(), HOST_CALLBACK_VALUE_REFUSAL);
                    continue;
                }
                self.callback_slots.insert(e.span());
                // A kept function the host awaits beside its other work: its awaits are real.
                if let Expression::Identifier(id) = e
                    && !self.is_scoped(id.name.as_str())
                {
                    self.note_host_concurrent(Some(id.name.to_string()));
                }
            } else if matches!(e, Expression::ArrowFunctionExpression(a) if a.r#async) {
                self.wrong_slots.insert(e.span());
            }
        }
    }

    /// J103-UM3: an async arrow handed to a host-callback parameter: a nested `async def` before
    /// the statement, handed over unstarted (the host calls it and awaits it on its own loop).
    /// Its body is a kept body that runs work at once: every `await` a real one.
    fn host_callback(&mut self, a: &ArrowFunctionExpression<'_>) -> Py {
        if self.in_callback > 0 || self.scopes.is_empty() {
            return self.refuse(a.span, HOST_CALLBACK_PLACE_REFUSAL);
        }
        self.note_host_concurrent(None);
        let name = format!("_js_fn{}", self.tmp);
        self.tmp += 1;
        let mut lines = Vec::new();
        let indent = self.cur_indent;
        self.host_async = true;
        self.nested_def_with(&name, a, indent, &mut lines, true);
        self.pre.extend(lines);
        Py::atom(name)
    }

    /// J103-UM3: what a host runs beside its other work runs work at once (`Assume::concurrent`):
    /// the named kept function, or (for an arrow) the module function lowered, so that the kept
    /// functions its callbacks await (`kept_edges`) are concurrent too.
    fn note_host_concurrent(&mut self, kept: Option<String>) {
        if let Some(f) = kept.or_else(|| self.cur_fn.as_ref().map(|(f, _)| f.clone())) {
            self.observed.concurrent.insert(f);
        }
    }

    /// J103-UX3 (M2): calling `callee` calls a value the compiler does not know the function of:
    /// a Promise-callable binding, any other local or parameter, a field (a member no class
    /// declares as a method), an element, the answer of another call. A module function, an
    /// import, an adapter or a class's method is not one.
    fn calls_a_value(&self, callee: &Expression<'_>) -> bool {
        match strip(callee) {
            Expression::Identifier(id) => {
                let name = id.name.as_str();
                self.async_locals.contains(name)
                    || (self.is_scoped(name) && !self.kept_locals.contains(name))
            }
            Expression::StaticMemberExpression(m) => {
                if let Expression::Identifier(ns) = strip(&m.object)
                    && !self.is_scoped(ns.name.as_str())
                    && self.namespaces.contains_key(ns.name.as_str())
                {
                    return false;
                }
                !self.ctx.class_methods.contains(m.property.name.as_str())
            }
            Expression::Super(_) => false,
            _ => true,
        }
    }

    /// J103-UM3: `callee` is a binding annotated Promise-callable (`async_locals`).
    fn is_promise_binding(&self, callee: &Expression<'_>) -> bool {
        match strip(callee) {
            Expression::Identifier(id) => self.async_locals.contains(id.name.as_str()),
            // J103-UM4: a held field, in a kept method of a class that holds it.
            Expression::StaticMemberExpression(m) => {
                self.in_kept_method
                    && matches!(strip(&m.object), Expression::ThisExpression(_))
                    && self
                        .ctx
                        .held_fields
                        .get(m.property.name.as_str())
                        .is_some_and(|h| self.cur_class.as_ref().is_some_and(|k| h.contains(k)))
            }
            _ => false,
        }
    }

    fn call(&mut self, c: &CallExpression<'_>) -> Py {
        // J87: the call is a whole expression statement (its value is discarded).
        let as_statement = std::mem::take(&mut self.statement_call);
        let generator_ok = std::mem::take(&mut self.generator_call_ok);
        if c.optional {
            return self.refuse(c.span, "optional call");
        }
        // J103-U4: the `super(...)` an Error subclass's constructor opens with is its base's
        // `__init__`; `this` is not bound while its arguments are evaluated.
        if let Expression::Super(_) = &c.callee {
            let Some(base) = self.super_base.take() else {
                return self.refuse(
                    c.span,
                    "super(...) anywhere but as the first statement of a constructor",
                );
            };
            let saved = std::mem::replace(&mut self.before_super, true);
            let lowered = self.args_py(&c.arguments, None, false);
            self.before_super = saved;
            let Some(lowered) = lowered else {
                return Py::atom("None");
            };
            let mut args = vec!["self".to_string()];
            args.extend(lowered.iter().map(|a| a.code.clone()));
            return Py::atom(format!("{base}.__init__({})", args.join(", ")));
        }
        // J103-UM4: a held field called anywhere but in its class's kept methods; a method some
        // implementations of which are kept and others not.
        if let Expression::StaticMemberExpression(m) = strip(&c.callee) {
            if let Some(refused) = self.held_read(m) {
                return refused;
            }
            if let Dispatch::Mixed(construct) = self.method_dispatch(m) {
                return self.refuse(c.span, construct);
            }
        }
        // J103-UM3: the arguments a registration adapter takes as host callbacks.
        if let Some(params) = self.callback_params_of(&c.callee) {
            self.callback_args(&params, &c.arguments);
        }
        // J103-C1: an async call is the operand of `await`, nowhere else.
        if self.awaited_call != Some(c.span) && self.is_async_callee(&c.callee) {
            if self.is_kept_callee(&c.callee) {
                // J103-UM2: in a kept function, a kept call whose promise is combined, chained or
                // held in a const: an eager task, started at the call as JS starts it.
                if self.in_kept() && self.promise_slots.contains(&c.span) {
                    self.note_concurrent();
                    self.note_kept_edge(&c.callee);
                    let saved = self.awaited_call.replace(c.span);
                    let value = self.call(c);
                    self.awaited_call = saved;
                    return Py::atom(format!("_js_start({})", value.code));
                }
                // J103-UM1: a kept function's call held, returned or made from sync code.
                return self.refuse(c.span, KEPT_UNAWAITED_REFUSAL);
            }
            return self.refuse(c.span, "async call anywhere but as the operand of await");
        }
        if let Expression::Identifier(id) = strip(&c.callee)
            && !self.is_scoped(id.name.as_str())
        {
            let kept = self.is_kept_callee(&c.callee);
            self.allow_promise_args(id.name.as_str(), &c.arguments, kept, None);
        }
        if let Expression::StaticMemberExpression(m) = strip(&c.callee) {
            let name = m.property.name.as_str();
            if matches!(strip(&m.object), Expression::Identifier(id) if id.name == "Promise" && !self.is_local("Promise"))
            {
                // J103-UM2: the combinators, in a kept function.
                if self.in_kept() && matches!(name, "all" | "allSettled" | "race" | "any") {
                    return self.combinator(c, name);
                }
                let construct = self.keep_hint(PROMISE_REFUSAL);
                return self.refuse(c.span, construct);
            }
            // J103-UM2: a promise of a kept function, chained.
            if matches!(name, "then" | "catch" | "finally")
                && self.in_kept()
                && self.is_promise_expr(&m.object)
            {
                return self.promise_method(c, m, name);
            }
            if matches!(name, "then" | "catch" | "finally")
                && !self.ctx.class_methods.contains(name)
            {
                let construct = self.keep_hint(&format!(
                    "promise method .{name} (await the async call instead)"
                ));
                return self.refuse(c.span, construct);
            }
        }
        match strip(&c.callee) {
            Expression::Identifier(id) => {
                let name = id.name.as_str();
                // J89-4a: a generator's object is iterated where it is made, so it is never held
                // (a JS `break` closes it; a Python one leaves it open to be iterated again).
                if !generator_ok && !self.is_scoped(name) && self.generator_fns.contains(name) {
                    return self.refuse(
                        c.span,
                        "generator function called anywhere but as a for-of's iterable or an array spread",
                    );
                }
                // J91-2 (#341): `parseInt(<hash chain>.slice(0, N), 16)`, the hash chain J90-P2's
                // (`createHash(alg).update(x, 'utf8').digest('hex')`) and N a whole literal in
                // `[1, 13]`: `hash_hex_int(alg, x, N)`, the int of the digest's first N hex digits
                // (below 16**13 = 2**52, an index). `x` is evaluated first and nothing else can
                // throw before the hash reads it, as in JS.
                if name == "parseInt"
                    && !self.is_local(name)
                    && let Some((alg, data, digits)) = self.hash_int_chain(c)
                {
                    self.imports
                        .entry(self.ctx.adapter_module.clone())
                        .or_default()
                        .insert("hash_hex_int".to_string());
                    let value = self.expr(data);
                    return len_idx(returned(
                        Ret::Num,
                        format!("hash_hex_int({}, {}, {digits})", py_str(alg), value.code),
                    ));
                }
                if !self.is_local(name)
                    && let Some(&(_, helper, min, max, ret)) =
                        GLOBAL_CALLS.iter().find(|(n, ..)| *n == name)
                {
                    if c.arguments.len() < min || c.arguments.len() > max {
                        let construct = format!("argument count for {name}()");
                        return self.refuse(c.span, construct);
                    }
                    // J103-U3 (J103-D9 design (d)): `BigInt(Math.trunc(y))`, `y` a name proven a
                    // finite float (`types::Fact::{f64, finite}`): `int(y)`, Python's exact
                    // truncation toward zero, is the integer `Math.trunc` keeps and `BigInt` takes
                    // (a `-0` truncation is `0n`, as `int(-0.5)` is `0`), so `_JsBigInt(int(y))`.
                    if helper == "_js_bigint"
                        && let Some(y) = self.finite_float_trunc(&c.arguments)
                    {
                        return Py {
                            is_big: true,
                            is_bigint: true,
                            ..Py::atom(format!("_JsBigInt(int({y}))"))
                        };
                    }
                    let Some(args) = self.args_py(&c.arguments, None, false) else {
                        return Py::atom("None");
                    };
                    // J103-U2: `BigInt(x)`, `x` a proven number: `_js_bigint` answers a fresh
                    // `_JsBigInt` itself (or raises RangeError), so the value is `big`; `x` a safe
                    // int: `_JsBigInt(x)`, the helper's J103-D7 first branch, inline.
                    if helper == "_js_bigint"
                        && let [x] = args.as_slice()
                        && x.is_num
                        && x.is_double
                        && !x.top
                        && !x.code.starts_with('*')
                    {
                        let code = if x.is_int {
                            format!("_JsBigInt({})", x.code)
                        } else {
                            format!("_js_bigint({})", x.code)
                        };
                        return Py {
                            is_big: true,
                            is_bigint: true,
                            ..Py::atom(code)
                        };
                    }
                    let args: Vec<String> = args.into_iter().map(|a| a.code).collect();
                    return returned(ret, format!("{helper}({})", args.join(", ")));
                }
                if self.classes.contains_key(name) && !self.scopes.iter().any(|s| s.contains(name))
                {
                    return self.refuse(c.span, "calling a class without new");
                }
                if !self.is_scoped(name)
                    && let Some(sig) = self.sigs.get(name).cloned()
                {
                    return self.module_call(name, &sig, c);
                }
                // J91-3 (#341): a direct call of a local function (`Seal::Call`).
                if self.is_scoped(name) {
                    self.seal = Some(Seal::Call);
                }
                let callee = self.resolve(name, id.span);
                // J88-2: an adapter function called with `...xs` of an array PROVEN a list.
                if self.adapter_fns.contains(name)
                    && !self.is_scoped(name)
                    && c.arguments
                        .iter()
                        .any(|a| matches!(a, Argument::SpreadElement(_)))
                {
                    let mut codes = Vec::new();
                    for arg in &c.arguments {
                        match arg {
                            Argument::SpreadElement(spread) => {
                                let value = self.expr(&spread.argument);
                                if !value.is_list {
                                    return self.refuse(
                                        spread.span,
                                        "spread of a value not proven an array",
                                    );
                                }
                                codes.push(format!("*{}", value.at(ATOM)));
                            }
                            other => {
                                let e = other.as_expression().expect("not a spread");
                                codes.push(self.expr(e).code);
                            }
                        }
                    }
                    return Py::atom(format!("{}({})", callee.code, codes.join(", ")));
                }
                let Some(lowered) = self.args_py(&c.arguments, None, false) else {
                    return Py::atom("None");
                };
                let args: Vec<String> = lowered.iter().map(|a| a.code.clone()).collect();
                let called = Py::atom(format!("{}({})", callee.code, args.join(", ")));
                // J91-3 (#341): an adapter whose row promises a `str` (`Contract::Str`): its answer.
                if self.str_fns.contains(name) && !self.is_scoped(name) {
                    return Py {
                        is_str: true,
                        ..called
                    };
                }
                // J94-3P: an adapter whose row promises a `bool` (`Contract::Bool`): its answer.
                if self.bool_fns.contains(name) && !self.is_scoped(name) {
                    return Py {
                        is_bool: true,
                        ..called
                    };
                }
                // J91-3 (#341): a function of another compiled module proves of its answer what
                // its returns proved there (`ModuleExports::rets`).
                match self
                    .imported_rets
                    .get(name)
                    .filter(|_| !self.is_scoped(name))
                {
                    Some(fact) => {
                        let fact = fact.clone();
                        called.with_fact(Some(&fact))
                    }
                    None => called,
                }
            }
            Expression::StaticMemberExpression(m) => {
                if m.optional {
                    return self.refuse(m.span, "optional chaining");
                }
                let method = m.property.name.as_str();
                // J86: `this.m(...)` calls a method the class declares, directly.
                if let Expression::ThisExpression(_) = strip(&m.object) {
                    let declared = self
                        .class_ctx
                        .as_ref()
                        .is_some_and(|class| class.methods.contains(method));
                    // J88-2: `this.f(...)` where `f` is a FIELD holding a function (a clock the
                    // constructor was given): the attribute called. JS passes `this` and Python
                    // does not, which only a function reading `this` could see; such a function
                    // is a method or a class, never a field value ts2py compiles.
                    let field = self
                        .class_ctx
                        .as_ref()
                        .is_some_and(|class| class.members.contains(method));
                    if !declared && field {
                        let Some(args) = self.args(&c.arguments, None, false) else {
                            return Py::atom("None");
                        };
                        return Py::atom(format!("self.{method}({})", args.join(", ")));
                    }
                    if !declared {
                        let construct =
                            format!("this.{method}() for a method the class does not declare");
                        return self.refuse(c.span, construct);
                    }
                    let Some(args) = self.args(&c.arguments, None, false) else {
                        return Py::atom("None");
                    };
                    // J103-UM5: a kept public method of an exported class (a subclass may keep
                    // its own under either name): the receiver's class decides at the call.
                    if self.kept_by_private_name(method)
                        && self.cur_class.as_ref().is_some_and(|key| {
                            !self
                                .ctx
                                .private_kept
                                .contains(&(key.clone(), method.to_string()))
                        })
                        && self.is_kept_callee(&c.callee)
                    {
                        let mut all = vec!["self".to_string(), py_str(method)];
                        all.extend(args);
                        return Py::atom(format!("_js_invoke_kept({})", all.join(", ")));
                    }
                    let py = self.method_py(method);
                    return Py::atom(format!("self.{py}({})", args.join(", ")));
                }
                // J88-2: `new Date(ms).toISOString()`.
                if method == "toISOString"
                    && c.arguments.is_empty()
                    && let Expression::NewExpression(n) = strip(&m.object)
                    && matches!(strip(&n.callee), Expression::Identifier(d) if d.name == "Date")
                    && !self.is_local("Date")
                    && n.arguments.is_empty()
                {
                    // J89-4a: `new Date().toISOString()` is the clock now: `new Date(Date.now())`.
                    return returned(Ret::Str, "_js_date_to_iso(_js_now())".to_string());
                }
                if method == "toISOString"
                    && c.arguments.is_empty()
                    && let Expression::NewExpression(n) = strip(&m.object)
                    && matches!(strip(&n.callee), Expression::Identifier(d) if d.name == "Date")
                    && !self.is_local("Date")
                    && n.arguments.len() == 1
                {
                    let Some(args) = self.args(&n.arguments, None, false) else {
                        return Py::atom("None");
                    };
                    return returned(Ret::Str, format!("_js_date_to_iso({})", args[0]));
                }
                // J93-3 (#316 G5): `new Date(ms).getUTC<Field>()` for the six calendar and clock
                // fields: `_js_date_utc(ms, "<Field>")`, the field of TimeClip(ms) or NaN.
                if let Some(part) = method.strip_prefix("getUTC")
                    && matches!(
                        part,
                        "FullYear"
                            | "Month"
                            | "Date"
                            | "Hours"
                            | "Minutes"
                            | "Seconds"
                            | "Milliseconds"
                    )
                    && c.arguments.is_empty()
                    && let Expression::NewExpression(n) = strip(&m.object)
                    && matches!(strip(&n.callee), Expression::Identifier(d) if d.name == "Date")
                    && !self.is_local("Date")
                    && n.arguments.len() == 1
                {
                    let Some(args) = self.args(&n.arguments, None, false) else {
                        return Py::atom("None");
                    };
                    return returned(
                        Ret::Num,
                        format!("_js_date_utc({}, {})", args[0], py_str(part)),
                    );
                }
                // J90-P2: `createHash('sha256' | 'sha1').update(x, 'utf8').digest('hex')` (the
                // node:crypto adapter): `hash_hex(alg, x)`, the three calls' checks and bytes at
                // once. The algorithm is a literal the adapter takes, so no call can throw before
                // `x` is evaluated, as in JS.
                if method == "digest"
                    && let Some((alg, data)) = self.hash_chain(c, m)
                {
                    self.imports
                        .entry(self.ctx.adapter_module.clone())
                        .or_default()
                        .insert("hash_hex".to_string());
                    let value = self.expr(data);
                    return returned(
                        Ret::Str,
                        format!("hash_hex({}, {})", py_str(alg), value.code),
                    );
                }
                // J94-4 (#316 G6): `o.f(...)` for `o` a module `const` bound to an object literal
                // of module functions (`fn_objects`, a seam table) and `f` one of its keys that
                // names a function declaration: `o["f"](...)`, the function the key holds when
                // the call runs (a test may have replaced it). JS also passes `o` as `this`, which
                // no compiled function declaration reads.
                if let Expression::Identifier(object) = strip(&m.object)
                    && !self.is_scoped(object.name.as_str())
                    && let Some(func) = self
                        .fn_objects
                        .get(object.name.as_str())
                        .and_then(|table| table.get(method))
                    && self.sigs.contains_key(func.as_str())
                    && !self.generator_fns.contains(func.as_str())
                    && !self.is_scoped(func.as_str())
                {
                    let receiver = self.expr(&m.object);
                    let Some(args) = self.args(&c.arguments, None, false) else {
                        return Py::atom("None");
                    };
                    return Py::atom(format!(
                        "{}[{}]({})",
                        receiver.at(ATOM),
                        py_str(method),
                        args.join(", ")
                    ));
                }
                if let Expression::Identifier(object) = strip(&m.object)
                    && !self.is_local(object.name.as_str())
                    && !self.classes.contains_key(object.name.as_str())
                {
                    return self.static_call(object.name.as_str(), method, c);
                }
                // J94-5 (#316 G6): `ns.f.g(...)`, `ns` a namespace-imported Node module
                // (`fs.realpathSync.native(p)`): the module's adapter row named `f.g`, called
                // with the arguments as given; no row is a refusal, as for `ns.f(...)`.
                if let Expression::StaticMemberExpression(inner) = strip(&m.object)
                    && let Expression::Identifier(ns) = strip(&inner.object)
                    && !self.is_local(ns.name.as_str())
                    && self.namespaces.contains_key(ns.name.as_str())
                {
                    let dotted = format!("{}.{method}", inner.property.name);
                    return self.static_call(ns.name.as_str(), &dotted, c);
                }
                // J88-2: `C.m(...)`, a static method a compiled class declares.
                if let Expression::Identifier(object) = strip(&m.object)
                    && !self.is_scoped(object.name.as_str())
                    && let Some(py) = self.classes.get(object.name.as_str()).cloned()
                {
                    let Some(args) = self.args(&c.arguments, None, false) else {
                        return Py::atom("None");
                    };
                    return Py::atom(format!("{py}.{method}({})", args.join(", ")));
                }
                let builtin = METHODS.iter().find(|(name, ..)| *name == method);
                let class_method = self.ctx.class_methods.contains(method)
                    || self.imported_methods.contains(method);
                let Some(&(_, min, max, callback, ret)) = builtin else {
                    if class_method {
                        // J86: a method a compiled class (or an adapter class) declares.
                        let receiver = self.expr(&m.object);
                        let Some(args) = self.args(&c.arguments, None, false) else {
                            return Py::atom("None");
                        };
                        let mut all = vec![receiver.code, py_str(method)];
                        all.extend(args);
                        // J103-UM5: a kept call some class answers under its private name.
                        let helper = if self.kept_by_private_name(method)
                            && self.is_kept_callee(&c.callee)
                        {
                            "_js_invoke_kept"
                        } else {
                            "_js_invoke"
                        };
                        return Py::atom(format!("{helper}({})", all.join(", ")));
                    }
                    let construct = format!("builtin method .{method}");
                    return self.refuse(c.span, construct);
                };
                // A name a class shares with a builtin is dispatched at run time, so the builtin's
                // arity is checked only when no class could be the receiver.
                if !class_method && (c.arguments.len() < min || c.arguments.len() > max) {
                    let construct = format!("argument count for .{method}");
                    return self.refuse(c.span, construct);
                }
                // J103-U6 (B3): `s.matchAll(re)` is an iterator in JS and a list of the match
                // arrays here; the two iterate alike, and differ anywhere else (`.next()`,
                // `.length`, the iterator helpers), so the call stands only where it is iterated at
                // once.
                if method == "matchAll" && !class_method && !generator_ok {
                    return self.refuse(
                        c.span,
                        "matchAll anywhere but as a for-of's iterable or an array spread",
                    );
                }
                // J87-3: an adapter function may be `.sort`'s comparator (`xs.sort(cmpCodepoint)`):
                // `_js_m_sort` calls it with exactly the two values JS passes.
                let callback = match c.arguments.first().and_then(Argument::as_expression) {
                    Some(Expression::Identifier(id))
                        if method == "sort"
                            && self.adapter_fns.contains(id.name.as_str())
                            && !self.is_scoped(id.name.as_str()) =>
                    {
                        None
                    }
                    _ => callback,
                };
                // J89-3: `xs.sort((a, b) => t[b] - t[a] || a - b)` (or `t[a] - t[b]`) for `t` a
                // Float64Array: a key sort when the items allow it (`_js_sort_by_f64`), else the
                // general sort with the same comparator.
                let by_key = if method == "sort" && c.arguments.len() == 1 {
                    c.arguments[0]
                        .as_expression()
                        .and_then(|e| self.key_comparator(e))
                } else {
                    None
                };
                // J90-P: `xs.sort((a, b) => k(a) - k(b))` (or `k(b) - k(a)`) for a pure key `k`:
                // a stable sort by the keys when every key is a number and none is NaN
                // (`_js_sort_keyed`), else the general sort with the same comparator.
                let keyed = if method == "sort"
                    && !class_method
                    && by_key.is_none()
                    && c.arguments.len() == 1
                {
                    c.arguments[0]
                        .as_expression()
                        .and_then(|e| self.keyed_comparator(e))
                } else {
                    None
                };
                // J90-P2: `xs.sort((a, b) => k1(a) - k1(b) || cmpCodepoint(k2(a), k2(b)) || ...)`:
                // stable sorts by each key, last first, when every key is a number JS holds
                // exactly and none is NaN (a code-point key: a `str`), else the general sort.
                let lex = if method == "sort"
                    && !class_method
                    && by_key.is_none()
                    && keyed.is_none()
                    && c.arguments.len() == 1
                {
                    c.arguments[0]
                        .as_expression()
                        .and_then(|e| self.lex_comparator(e))
                } else {
                    None
                };
                // J90-2: `xs.every((x) => Number.isInteger(x))` / `xs.every((x) => typeof x ===
                // 'string')`, the hot index's shape checks over 5,000-element columns: one helper
                // per test, which answers at C speed for a list of exactly that Python type and
                // runs the same per-element test as the general lowering otherwise.
                if method == "every"
                    && !class_method
                    && c.arguments.len() == 1
                    && let Some(test) = c.arguments[0]
                        .as_expression()
                        .and_then(|e| self.every_test(e))
                {
                    let receiver = self.expr(&m.object);
                    let result =
                        returned(Ret::Bool, format!("_js_every_{test}({})", receiver.code));
                    return if receiver.top {
                        result.with_fact(None)
                    } else {
                        result
                    };
                }
                // J90-P2: `xs.every/some/map/filter((x) => e)` with one plain parameter and no
                // function inside `e`: the comprehension `_js_m_every` (...) runs, with `e` inline
                // instead of a lambda called per element.
                if matches!(method, "every" | "some" | "map" | "filter")
                    && !class_method
                    && c.arguments.len() == 1
                    && let Some(Expression::ArrowFunctionExpression(arrow)) =
                        c.arguments[0].as_expression().map(strip)
                    && self.inlinable_callback(arrow)
                {
                    // J90-P6: the comprehension's iterable, where `:=` is a SyntaxError.
                    // J103-U3: iterated where it is read, as a for-of's iterable (`Seal::Use`).
                    self.no_walrus += 1;
                    self.seal_next(&m.object, Seal::Use);
                    self.sealed_sort = matches!(strip(&m.object), Expression::CallExpression(s)
                        if matches!(strip(&s.callee), Expression::StaticMemberExpression(sm)
                            if sm.property.name == "sort"));
                    let receiver = self.expr(&m.object);
                    self.sealed_sort = false;
                    self.no_walrus -= 1;
                    let items = if receiver.is_list {
                        receiver.at(OR + 1)
                    } else {
                        format!("_js_array({}, {})", py_str(method), receiver.code)
                    };
                    self.hot_comp += 1;
                    let (param, value) = self.inline_callback(
                        arrow,
                        matches!(method, "every" | "some"),
                        element_param(&receiver),
                    );
                    self.hot_comp -= 1;
                    // A comprehension's element may be a conditional expression; its `if` clause
                    // may not.
                    let test = |v: &Py, prec: u8| {
                        if v.is_bool {
                            v.at(prec)
                        } else {
                            format!("_js_truthy({})", v.code)
                        }
                    };
                    let (code, ret) = match method {
                        "every" => (
                            format!("all({} for {param} in {items})", test(&value, TERNARY)),
                            Ret::Bool,
                        ),
                        "some" => (
                            format!("any({} for {param} in {items})", test(&value, TERNARY)),
                            Ret::Bool,
                        ),
                        "map" => (
                            format!("[{} for {param} in {items}]", value.at(TERNARY)),
                            Ret::List,
                        ),
                        _ => (
                            format!("[{param} for {param} in {items} if {}]", test(&value, OR)),
                            Ret::List,
                        ),
                    };
                    let result = returned(ret, code);
                    if receiver.top || value.top {
                        return result.with_fact(None);
                    }
                    // J103-U3: `map`'s comprehension is a fresh list of what the body gave.
                    if method == "map" {
                        return result.with_fact(Some(&Fact {
                            list: true,
                            own: true,
                            elem: Some(Box::new(value.fact().shallow())),
                            ..Fact::default()
                        }));
                    }
                    return result;
                }
                // J91-3 (#341): these read or change the receiver in place (`Seal::Use`).
                // J103-U3: and `sort`, which reorders it in place (its comparator is handed
                // elements, never the array), where its answer (the array itself) is not held: a
                // statement, or the receiver an inline comprehension iterates (`sealed_sort`).
                let sealed_sort = std::mem::take(&mut self.sealed_sort);
                if matches!(method, "push" | "set" | "get" | "has" | "add")
                    || method == "sort" && (as_statement || sealed_sort)
                {
                    self.seal_next(&m.object, Seal::Use);
                }
                let receiver = self.expr(&m.object);
                // J89-4a: `a.splice(start, count, ...xs)`, `xs` proven a list.
                let splice_spread = method == "splice";
                self.spread_list = splice_spread;
                // J103-U3: a comparator's parameters are elements of the receiver.
                self.sort_elem = (method == "sort"
                    && !class_method
                    && c.arguments.len() == 1
                    && matches!(
                        c.arguments[0].as_expression().map(strip),
                        Some(Expression::ArrowFunctionExpression(a))
                            if !matches!(a.body, ArrowFunctionBody::FunctionBody(_))
                    ))
                .then(|| element_param(&receiver));
                let lowered =
                    self.args_py(&c.arguments, callback, method == "push" || splice_spread);
                self.sort_elem = None;
                let Some(args) = lowered else {
                    return Py::atom("None");
                };
                let spread = c
                    .arguments
                    .iter()
                    .any(|a| matches!(a, Argument::SpreadElement(_)));
                // J91-3 (#341): what a `push` / `set` / `add` puts into a local `const` (`fill`).
                if let Some(fact) = fill_fact(method, &args, spread) {
                    self.fill(&m.object, fact);
                }
                if let Some((keys, descending)) = by_key {
                    let code = format!(
                        "_js_sort_by_f64({}, {}, {}, {})",
                        receiver.code,
                        py_name(&keys, false, false),
                        if descending { "True" } else { "False" },
                        args[0].code
                    );
                    let result = returned(Ret::List, code);
                    return if receiver.top {
                        result.with_fact(None)
                    } else {
                        result
                    };
                }
                if let Some((arrow, key, descending)) = keyed {
                    // J90-PF: `(a, b) => a - b` (or `b - a`): the item is its own key, so a list
                    // of safe ints sorts by value (`_js_sort_num`), else `_js_sort_keyed` as before.
                    let identity = matches!(
                        (strip(key), &arrow.params.items[0].pattern),
                        (Expression::Identifier(k), BindingPattern::BindingIdentifier(p))
                            if k.name == p.name
                    );
                    let flag = if descending { "True" } else { "False" };
                    let code = if identity {
                        format!(
                            "_js_sort_num({}, {}, {})",
                            receiver.code, flag, args[0].code
                        )
                    } else {
                        let key = self.key_lambda(arrow, key, element_param(&receiver));
                        format!(
                            "_js_sort_keyed({}, {}, {}, {})",
                            receiver.code, key, flag, args[0].code
                        )
                    };
                    let result = returned(Ret::List, code);
                    return if receiver.top {
                        result.with_fact(None)
                    } else {
                        sorted_in_place(&receiver, result)
                    };
                }
                if let Some((arrow, parts)) = lex {
                    let parts: Vec<String> = parts
                        .into_iter()
                        .map(|(key, descending, cp)| {
                            let key = self.key_lambda(arrow, key, element_param(&receiver));
                            let flag = |b: bool| if b { "True" } else { "False" };
                            format!("({key}, {}, {})", flag(descending), flag(cp))
                        })
                        .collect();
                    let code = format!(
                        "_js_sort_lex({}, ({},), {})",
                        receiver.code,
                        parts.join(", "),
                        args[0].code
                    );
                    let result = returned(Ret::List, code);
                    return if receiver.top {
                        result.with_fact(None)
                    } else {
                        sorted_in_place(&receiver, result)
                    };
                }
                // J90-PF: `[...new Set(xs)].sort(cmp)`, `cmp` an adapter whose row promises
                // code-point order (not a local) and `Set` the builtin: `_js_sort_unique(xs, cmp)`,
                // which answers `sorted(set(xs))` for a list of `str`s and the general lowering's
                // own `_js_m_sort([*_JsSet(xs)], cmp)` for anything else.
                if method == "sort"
                    && !class_method
                    && !spread
                    && args.len() == 1
                    && simple_operand(&args[0].code)
                    && matches!(c.arguments[0].as_expression().map(strip),
                        Some(Expression::Identifier(id))
                            if self.codepoint_fns.contains(id.name.as_str())
                                && !self.is_scoped(id.name.as_str()))
                    && let Some(inner) = self.set_spread(&m.object, &receiver.code)
                {
                    let code = format!("_js_sort_unique({inner}, {})", args[0].code);
                    let result = returned(Ret::List, code);
                    return if receiver.top {
                        result.with_fact(None)
                    } else {
                        result
                    };
                }
                // J94-4P: `Object.keys(o).sort(cmp)`, `cmp` an adapter whose row promises
                // code-point order (not a local) and `Object` the builtin: `_js_sorted_keys(o,
                // cmp)`, which answers `sorted(o)` for a dict whose keys are all `str`s (its own
                // keys, each a key `Object.keys` answers; code-point order is `str`'s own `<`,
                // and no two keys tie, so the order `Object.keys` gave them is gone) and the
                // general lowering's own `_js_m_sort(_js_object_keys(o), cmp)` for anything else.
                if method == "sort"
                    && !class_method
                    && !spread
                    && args.len() == 1
                    && simple_operand(&args[0].code)
                    && matches!(c.arguments[0].as_expression().map(strip),
                        Some(Expression::Identifier(id))
                            if self.codepoint_fns.contains(id.name.as_str())
                                && !self.is_scoped(id.name.as_str()))
                    && let Some(inner) = self.object_keys_of(&m.object, &receiver.code)
                {
                    let code = format!("_js_sorted_keys({inner}, {})", args[0].code);
                    let result = returned(Ret::List, code);
                    return if receiver.top {
                        result.with_fact(None)
                    } else {
                        result
                    };
                }
                let optimistic = receiver.top || args.iter().any(|a| a.top);
                if !optimistic
                    && !spread
                    && (class_method || (args.len() >= min && args.len() <= max))
                    && let Some(fast) =
                        self.fast_method(method, &receiver, &args, as_statement, c, &m.object)
                {
                    return fast;
                }
                let arg_facts: Vec<Fact> = args.iter().map(Py::fact).collect();
                // J103-U3: `xs.map(cb)`, `cb` a hoisted callback whose every return is proven
                // (`Py::returns`): `_js_m_map` answers a fresh list of what `cb` returned.
                let map_returns = match args.as_slice() {
                    [cb] if method == "map" => cb.returns.clone(),
                    _ => None,
                };
                let args: Vec<String> = args.into_iter().map(|a| a.code).collect();
                if class_method && method != "toString" {
                    // J86: a compiled class also declares this name, so the receiver decides, as
                    // JS's prototype lookup does: the instance's method, else the builtin.
                    // (`_js_m_toString` dispatches to an instance itself.)
                    let mut all = vec![receiver.code, py_str(method), format!("_js_m_{method}")];
                    all.extend(args);
                    let dispatched = Py::atom(format!("_js_dispatch({})", all.join(", ")));
                    // J94-7P (G6-17): under an optimistic operand the answer is optimistic too, as the
                    // builtin's below is: a round that has not proven the operand yet must not
                    // pin "nothing proven" on the binding it initialises (facts only shrink).
                    return if optimistic {
                        dispatched.with_fact(None)
                    } else {
                        dispatched
                    };
                }
                // J91-3 (#341): what the call proves of its answer from the receiver's or the
                // argument's contents (`contents_fact`), taken before the codes are moved.
                let contents = if optimistic || class_method {
                    None
                } else if let Some(returns) = map_returns {
                    Some(Fact {
                        list: true,
                        own: true,
                        elem: Some(Box::new(returns.shallow())),
                        ..Fact::default()
                    })
                } else {
                    contents_fact(method, &receiver, &arg_facts)
                };
                let mut all = vec![receiver.code];
                all.extend(args);
                let result = returned(ret, format!("_js_m_{method}({})", all.join(", ")));
                if optimistic {
                    return result.with_fact(None);
                }
                // J103-U6 (B3): `_js_m_matchAll` answers a fresh list of match arrays (each what
                // `exec` answers: `Fact::match_`) or raises.
                if method == "matchAll" {
                    let each = Fact {
                        match_: true,
                        ..Fact::default()
                    };
                    let fact = Fact {
                        list: true,
                        own: true,
                        elem: Some(Box::new(each)),
                        ..Fact::default()
                    };
                    return result.with_fact(Some(&fact));
                }
                match contents {
                    Some(fact) => result.with_fact(Some(&fact)),
                    None => result,
                }
            }
            other => self.refuse(other.span(), "call of a computed callee"),
        }
    }

    /// J90-2: `(x) => Number.isInteger(x)` is `"integer"`, `(x) => typeof x === 'string'` (or `==`)
    /// is `"string"`: a one-parameter arrow whose body is exactly that test of its parameter, with
    /// `Number` the global. Any other callback is the general `every`.
    fn every_test(&self, e: &Expression<'_>) -> Option<&'static str> {
        let Expression::ArrowFunctionExpression(arrow) = strip(e) else {
            return None;
        };
        if arrow.r#async || arrow.params.items.len() != 1 || arrow.params.rest.is_some() {
            return None;
        }
        let BindingPattern::BindingIdentifier(param) = &arrow.params.items[0].pattern else {
            return None;
        };
        let is_param = |e: &Expression<'_>| matches!(strip(e), Expression::Identifier(id) if id.name == param.name);
        let body = arrow.body.as_expression()?;
        match strip(body) {
            Expression::CallExpression(call)
                if call.arguments.len() == 1
                    && !call.optional
                    && call.arguments[0].as_expression().is_some_and(is_param) =>
            {
                let Expression::StaticMemberExpression(m) = strip(&call.callee) else {
                    return None;
                };
                let number =
                    matches!(strip(&m.object), Expression::Identifier(id) if id.name == "Number");
                (number && m.property.name == "isInteger" && !self.is_local("Number"))
                    .then_some("integer")
            }
            Expression::BinaryExpression(b)
                if matches!(
                    b.operator,
                    BinaryOperator::StrictEquality | BinaryOperator::Equality
                ) =>
            {
                let typeof_param = |e: &Expression<'_>| {
                    matches!(strip(e), Expression::UnaryExpression(u)
                        if u.operator == UnaryOperator::Typeof && is_param(&u.argument))
                };
                let string = |e: &Expression<'_>| matches!(strip(e), Expression::StringLiteral(s) if s.value == "string");
                ((typeof_param(&b.left) && string(&b.right))
                    || (string(&b.left) && typeof_param(&b.right)))
                .then_some("string")
            }
            _ => None,
        }
    }

    /// J89-3: `(a, b) => t[b] - t[a] || a - b` (descending, `true`) or `(a, b) => t[a] - t[b] ||
    /// a - b` for `t` a Float64Array in scope (non-null assertions and parentheses allowed): the
    /// array's name and the direction. Any other comparator is not a key sort.
    fn key_comparator(&self, e: &Expression<'_>) -> Option<(String, bool)> {
        let Expression::ArrowFunctionExpression(arrow) = strip(e) else {
            return None;
        };
        if arrow.r#async || arrow.params.items.len() != 2 || arrow.params.rest.is_some() {
            return None;
        }
        let param = |k: usize| match &arrow.params.items[k].pattern {
            BindingPattern::BindingIdentifier(id) => Some(id.name.to_string()),
            _ => None,
        };
        let (a, b) = (param(0)?, param(1)?);
        if a == b {
            return None;
        }
        let body = arrow.body.as_expression()?;
        let Expression::LogicalExpression(or) = strip(body) else {
            return None;
        };
        if or.operator != LogicalOperator::Or {
            return None;
        }
        let name = |e: &Expression<'_>| match strip(e) {
            Expression::Identifier(id) => Some(id.name.to_string()),
            _ => None,
        };
        fn difference<'b, 'a>(
            e: &'b Expression<'a>,
        ) -> Option<(&'b Expression<'a>, &'b Expression<'a>)> {
            match strip(e) {
                Expression::BinaryExpression(d) if d.operator == BinaryOperator::Subtraction => {
                    Some((&d.left, &d.right))
                }
                _ => None,
            }
        }
        // The tie-break: `a - b`.
        let (l, r) = difference(&or.right)?;
        if name(l)? != a || name(r)? != b {
            return None;
        }
        // The key: `t[x] - t[y]` with {x, y} = {a, b}.
        let (l, r) = difference(&or.left)?;
        let element = |e: &Expression<'_>| match strip(e) {
            Expression::ComputedMemberExpression(m) if !m.optional => {
                Some((self.typed_array(&m.object)?, name(&m.expression)?))
            }
            _ => None,
        };
        let ((t1, x), (t2, y)) = (element(l)?, element(r)?);
        if t1 != t2 || a == t1 || b == t1 {
            return None;
        }
        if x == b && y == a {
            Some((t1, true))
        } else if x == a && y == b {
            Some((t1, false))
        } else {
            None
        }
    }

    /// J90-P: `(a, b) => k(a) - k(b)` (ascending) or `(a, b) => k(b) - k(a)` (descending), where
    /// `k(x)` reads only `x`, other bindings, member reads and `.get(...)` (no compiled class
    /// declares `get`, so it is a Map's): an expression with no effect, whose value for an item is
    /// the same however often it is computed. The arrow, `k(a)` and whether it is descending.
    fn keyed_comparator<'b, 'a>(
        &self,
        e: &'b Expression<'a>,
    ) -> Option<(&'b ArrowFunctionExpression<'a>, &'b Expression<'a>, bool)> {
        let Expression::ArrowFunctionExpression(arrow) = strip(e) else {
            return None;
        };
        if arrow.r#async || arrow.params.items.len() != 2 || arrow.params.rest.is_some() {
            return None;
        }
        if arrow.params.items.iter().any(|p| p.initializer.is_some()) {
            return None;
        }
        let param = |k: usize| match &arrow.params.items[k].pattern {
            BindingPattern::BindingIdentifier(id) => Some(id.name.to_string()),
            _ => None,
        };
        let (a, b) = (param(0)?, param(1)?);
        if a == b || matches!(&arrow.body, ArrowFunctionBody::FunctionBody(_)) {
            return None;
        }
        let Expression::BinaryExpression(d) = strip(arrow.body.as_expression()?) else {
            return None;
        };
        if d.operator != BinaryOperator::Subtraction {
            return None;
        }
        // `l` is `k(b)` and `r` is `k(a)`: descending; the other way round: ascending.
        if self.swapped(&d.left, &d.right, &a, &b) {
            return Some((arrow, &d.right, true));
        }
        if self.swapped(&d.right, &d.left, &a, &b) {
            return Some((arrow, &d.left, false));
        }
        None
    }

    /// J90-P2: the `x` of `createHash(alg).update(x, 'utf8').digest('hex')`, `createHash` the
    /// node:crypto adapter (not a local) and `alg` the literal `'sha256'` or `'sha1'`: None for
    /// anything else (the calls are then lowered one by one).
    fn hash_chain<'b, 'a>(
        &self,
        c: &'b CallExpression<'a>,
        m: &'b StaticMemberExpression<'a>,
    ) -> Option<(&'static str, &'b Expression<'a>)> {
        let literal = |a: &Argument<'_>, want: &[&'static str]| -> Option<&'static str> {
            match a.as_expression().map(strip) {
                Some(Expression::StringLiteral(s)) => want.iter().copied().find(|w| s.value == *w),
                _ => None,
            }
        };
        if c.optional
            || m.optional
            || c.arguments.len() != 1
            || literal(&c.arguments[0], &["hex"]).is_none()
        {
            return None;
        }
        let Expression::CallExpression(update) = strip(&m.object) else {
            return None;
        };
        let Expression::StaticMemberExpression(um) = strip(&update.callee) else {
            return None;
        };
        if update.optional
            || um.optional
            || um.property.name != "update"
            || update.arguments.len() != 2
            || literal(&update.arguments[1], &["utf8"]).is_none()
        {
            return None;
        }
        let Expression::CallExpression(create) = strip(&um.object) else {
            return None;
        };
        let Expression::Identifier(f) = strip(&create.callee) else {
            return None;
        };
        let adapter = self.hash_fns.contains(f.name.as_str()) && !self.is_scoped(f.name.as_str());
        if !adapter || create.optional || create.arguments.len() != 1 {
            return None;
        }
        let alg = literal(&create.arguments[0], &["sha256", "sha1"])?;
        Some((alg, update.arguments[0].as_expression()?))
    }

    /// J91-2 (#341): the arguments of `parseInt(H.slice(0, N), 16)`, `H` a `hash_chain` and `N` a
    /// whole literal in `[1, 13]`: the algorithm, the hashed value and N. A sha1 hex digest has
    /// 40 digits and a sha256 one 64, so the slice is N digits, all `[0-9a-f]`, and `parseInt`
    /// reads every one of them: the int they spell, below 16**13 = 2**52.
    fn hash_int_chain<'b, 'a>(
        &self,
        c: &'b CallExpression<'a>,
    ) -> Option<(&'static str, &'b Expression<'a>, u32)> {
        let number = |a: &Argument<'_>| match a.as_expression().map(strip) {
            Some(Expression::NumericLiteral(n)) if n.value.fract() == 0.0 => Some(n.value),
            _ => None,
        };
        if c.optional || c.arguments.len() != 2 || number(&c.arguments[1]) != Some(16.0) {
            return None;
        }
        let Some(Expression::CallExpression(slice)) = c.arguments[0].as_expression().map(strip)
        else {
            return None;
        };
        let Expression::StaticMemberExpression(sm) = strip(&slice.callee) else {
            return None;
        };
        if slice.optional
            || sm.optional
            || sm.property.name != "slice"
            || slice.arguments.len() != 2
            || number(&slice.arguments[0]) != Some(0.0)
        {
            return None;
        }
        let digits = number(&slice.arguments[1]).filter(|n| (1.0..=13.0).contains(n))?;
        let Expression::CallExpression(digest) = strip(&sm.object) else {
            return None;
        };
        let Expression::StaticMemberExpression(dm) = strip(&digest.callee) else {
            return None;
        };
        if dm.property.name != "digest" {
            return None;
        }
        let (alg, data) = self.hash_chain(digest, dm)?;
        Some((alg, data, digits as u32))
    }

    /// J90-P2: `(a, b) => c1 || c2 || ... || cn`, each `ci` a key difference `k(a) - k(b)` /
    /// `k(b) - k(a)` or a code-point comparison `cmp(k(a), k(b))` / `cmp(k(b), k(a))` (`cmp` an
    /// adapter whose row promises `compare-codepoints`, not a local), every `k` pure as for
    /// `keyed_comparator`: the arrow and per part its `k(a)`, whether it is descending and whether
    /// it is a code-point part. Only a chain of two or more parts, or one code-point part (one
    /// difference alone is `keyed_comparator`'s).
    #[allow(clippy::type_complexity)]
    fn lex_comparator<'b, 'a>(
        &self,
        e: &'b Expression<'a>,
    ) -> Option<(
        &'b ArrowFunctionExpression<'a>,
        Vec<(&'b Expression<'a>, bool, bool)>,
    )> {
        let Expression::ArrowFunctionExpression(arrow) = strip(e) else {
            return None;
        };
        if arrow.r#async || arrow.params.items.len() != 2 || arrow.params.rest.is_some() {
            return None;
        }
        if arrow.params.items.iter().any(|p| p.initializer.is_some()) {
            return None;
        }
        let param = |k: usize| match &arrow.params.items[k].pattern {
            BindingPattern::BindingIdentifier(id) => Some(id.name.to_string()),
            _ => None,
        };
        let (a, b) = (param(0)?, param(1)?);
        if a == b || matches!(&arrow.body, ArrowFunctionBody::FunctionBody(_)) {
            return None;
        }
        fn chain<'b, 'a>(e: &'b Expression<'a>, out: &mut Vec<&'b Expression<'a>>) {
            match strip(e) {
                Expression::LogicalExpression(or) if or.operator == LogicalOperator::Or => {
                    chain(&or.left, out);
                    chain(&or.right, out);
                }
                other => out.push(other),
            }
        }
        let mut parts = Vec::new();
        chain(arrow.body.as_expression()?, &mut parts);
        let codepoint = |name: &str| self.codepoint_fns.contains(name) && !self.is_scoped(name);
        let mut keys = Vec::new();
        for part in parts {
            let (l, r, cp) = match part {
                Expression::BinaryExpression(d) if d.operator == BinaryOperator::Subtraction => {
                    (&d.left, &d.right, false)
                }
                Expression::CallExpression(c)
                    if !c.optional
                        && c.arguments.len() == 2
                        && matches!(strip(&c.callee), Expression::Identifier(id) if codepoint(id.name.as_str())) =>
                {
                    (
                        c.arguments[0].as_expression()?,
                        c.arguments[1].as_expression()?,
                        true,
                    )
                }
                _ => return None,
            };
            if self.swapped(l, r, &a, &b) {
                keys.push((r, true, cp));
            } else if self.swapped(r, l, &a, &b) {
                keys.push((l, false, cp));
            } else {
                return None;
            }
        }
        (keys.len() >= 2 || keys.first().is_some_and(|k| k.2)).then_some((arrow, keys))
    }

    /// J90-P: `l` is `r` with `a` read as `b`: the same pure expression of the other parameter.
    fn swapped(&self, l: &Expression<'_>, r: &Expression<'_>, a: &str, b: &str) -> bool {
        match (strip(l), strip(r)) {
            (Expression::Identifier(x), Expression::Identifier(y)) => {
                (x.name == b && y.name == a)
                    || (x.name == y.name && x.name != a && x.name != b && x.name != "undefined")
            }
            (Expression::NumericLiteral(x), Expression::NumericLiteral(y)) => {
                x.value.to_bits() == y.value.to_bits()
            }
            (Expression::StringLiteral(x), Expression::StringLiteral(y)) => x.value == y.value,
            (Expression::StaticMemberExpression(x), Expression::StaticMemberExpression(y)) => {
                !x.optional
                    && !y.optional
                    && x.property.name == y.property.name
                    && self.swapped(&x.object, &y.object, a, b)
            }
            // (A Float64Array's element is J89-3's key sort, `_js_sort_by_f64`, or the general one.)
            (Expression::ComputedMemberExpression(x), Expression::ComputedMemberExpression(y)) => {
                !x.optional
                    && !y.optional
                    && self.typed_array(&x.object).is_none()
                    && self.swapped(&x.object, &y.object, a, b)
                    && self.swapped(&x.expression, &y.expression, a, b)
            }
            (Expression::CallExpression(x), Expression::CallExpression(y)) => {
                fn get<'b, 'a>(
                    c: &'b CallExpression<'a>,
                ) -> Option<(&'b Expression<'a>, &'b Expression<'a>)> {
                    match strip(&c.callee) {
                        Expression::StaticMemberExpression(m)
                            if !c.optional && !m.optional && m.property.name == "get" =>
                        {
                            match c.arguments.as_slice() {
                                [arg] => arg.as_expression().map(|e| (&m.object, e)),
                                _ => None,
                            }
                        }
                        _ => None,
                    }
                }
                let (Some((xo, xa)), Some((yo, ya))) = (get(x), get(y)) else {
                    return false;
                };
                !self.ctx.class_methods.contains("get")
                    && !self.imported_methods.contains("get")
                    && self.swapped(xo, yo, a, b)
                    && self.swapped(xa, ya, a, b)
            }
            _ => false,
        }
    }

    /// J90-P: `lambda <a>, *_: <k(a)>`, `k(a)` lowered in a scope of the comparator's first
    /// parameter alone (as the comparator's own lowering binds it).
    /// J90-PF: the lowered `xs` of an array literal `[...new Set(xs)]` (one spread element, `Set`
    /// the builtin, one plain argument) whose lowering `code` is exactly `[*_JsSet(<xs>)]`; None
    /// for any other array or text.
    fn set_spread(&self, object: &Expression<'_>, code: &str) -> Option<String> {
        let Expression::ArrayExpression(array) = strip(object) else {
            return None;
        };
        let [ArrayExpressionElement::SpreadElement(spread)] = array.elements.as_slice() else {
            return None;
        };
        let Expression::NewExpression(n) = strip(&spread.argument) else {
            return None;
        };
        let builtin = matches!(strip(&n.callee), Expression::Identifier(id)
            if id.name == "Set" && !self.is_local("Set") && !self.classes.contains_key("Set"));
        if !builtin
            || n.arguments.len() != 1
            || matches!(n.arguments[0], Argument::SpreadElement(_))
        {
            return None;
        }
        let inner = code.strip_prefix("[*_JsSet(")?.strip_suffix(")]")?;
        one_expression(inner).then(|| inner.to_string())
    }

    /// J94-5P (G6-12): the `o` and `k` of `Object.hasOwn(o, k) ? o[k] : undefined`, `Object` and
    /// `undefined` the builtins (not a local, not a class), `o` the same name in the test and the
    /// read, and `k` the same name or the same string literal: nothing in the expression runs code
    /// between the test and the read, so reading `o` and `k` once each is the same.
    fn own_read<'b, 'c>(
        &self,
        c: &'b ConditionalExpression<'c>,
    ) -> Option<(&'b Expression<'c>, &'b Expression<'c>)> {
        let Expression::CallExpression(call) = strip(&c.test) else {
            return None;
        };
        let Expression::StaticMemberExpression(callee) = strip(&call.callee) else {
            return None;
        };
        let builtin = matches!(strip(&callee.object), Expression::Identifier(id)
            if id.name == "Object" && !self.is_local("Object") && !self.classes.contains_key("Object"));
        if !builtin
            || call.optional
            || callee.optional
            || callee.property.name != "hasOwn"
            || call.arguments.len() != 2
        {
            return None;
        }
        let object = call.arguments[0].as_expression()?;
        let key = call.arguments[1].as_expression()?;
        let Expression::ComputedMemberExpression(read) = strip(&c.consequent) else {
            return None;
        };
        let undefined = matches!(strip(&c.alternate), Expression::Identifier(u)
            if u.name == "undefined" && !self.is_local("undefined"));
        let same_name = |a: &Expression<'_>, b: &Expression<'_>| matches!((strip(a), strip(b)), (Expression::Identifier(x), Expression::Identifier(y)) if x.name == y.name);
        let same_key = same_name(key, &read.expression)
            || matches!((strip(key), strip(&read.expression)),
                (Expression::StringLiteral(x), Expression::StringLiteral(y)) if x.value == y.value);
        (undefined && !read.optional && same_name(object, &read.object) && same_key)
            .then_some((object, key))
    }

    /// J94-4P: `Object.keys(e)` of the builtin `Object` (not a local, not a class), one argument
    /// and no spread, lowered to `code`: the text of `e` (`_js_object_keys(<e>)`).
    fn object_keys_of(&self, object: &Expression<'_>, code: &str) -> Option<String> {
        let Expression::CallExpression(call) = strip(object) else {
            return None;
        };
        let Expression::StaticMemberExpression(callee) = strip(&call.callee) else {
            return None;
        };
        let builtin = matches!(strip(&callee.object), Expression::Identifier(id)
            if id.name == "Object" && !self.is_local("Object") && !self.classes.contains_key("Object"));
        if !builtin
            || callee.property.name != "keys"
            || call.arguments.len() != 1
            || matches!(call.arguments[0], Argument::SpreadElement(_))
        {
            return None;
        }
        let inner = code.strip_prefix("_js_object_keys(")?.strip_suffix(')')?;
        one_expression(inner).then(|| inner.to_string())
    }

    fn key_lambda(
        &mut self,
        arrow: &ArrowFunctionExpression<'_>,
        key: &Expression<'_>,
        element: Fact,
    ) -> String {
        let BindingPattern::BindingIdentifier(id) = &arrow.params.items[0].pattern else {
            unreachable!("keyed_comparator matched a plain parameter")
        };
        let py = py_name(id.name.as_str(), false, false);
        self.claim(id.name.as_str(), &py, id.span);
        let mut scope = HashSet::new();
        scope.insert(id.name.to_string());
        self.open_lambda();
        self.push_scope(scope, arrow.span.start);
        // J103-U3: an element of the receiver (`element_param`).
        self.bind(id.name.as_str(), element);
        self.rets.push(None);
        self.in_callback += 1;
        let value = self.expr(key);
        self.in_callback -= 1;
        self.rets.pop();
        self.pop_scope();
        // J93-PF: a generator expression's variable the key reads, keyword-only after `*_`.
        let binds: String = self
            .lambda_binds()
            .iter()
            .map(|b| format!(", {b}"))
            .collect();
        format!("lambda {py}, *_{binds}: {}", value.at(TERNARY))
    }

    fn static_call(&mut self, object: &str, method: &str, c: &CallExpression<'_>) -> Py {
        // J88-2: a function of a namespace-imported Node module, or a Node global's static
        // (`Buffer.from`): its adapter row, called with the arguments as given.
        let adapter = match self.namespaces.get(object) {
            Some(module) => {
                let module = module.clone();
                match self.ctx.adapters.import(&module, method) {
                    Some(a) if a.kind == AdapterKind::Function => Some(a),
                    _ => {
                        let construct = format!("{module} function {method}: no declared adapter");
                        return self.refuse(c.span, construct);
                    }
                }
            }
            None => self
                .ctx
                .adapters
                .global(&format!("{object}.{method}"))
                .filter(|a| a.kind == AdapterKind::Function),
        };
        if let Some(adapter) = adapter {
            self.imports
                .entry(self.ctx.adapter_module.clone())
                .or_default()
                .insert(adapter.py_name.to_string());
            let Some(args) = self.args(&c.arguments, None, false) else {
                return Py::atom("None");
            };
            return Py::atom(format!("{}({})", adapter.py_name, args.join(", ")));
        }
        // J88-2: `Atomics.wait(new Int32Array(new SharedArrayBuffer(4)), 0, 0, ms)`, the one
        // spelling of a synchronous sleep: nothing can notify that fresh buffer.
        if object == "Atomics" && method == "wait" && !self.is_local("Atomics") {
            let fresh = c.arguments.len() == 4
                && matches!(c.arguments[0].as_expression().map(strip), Some(Expression::NewExpression(n))
                    if matches!(strip(&n.callee), Expression::Identifier(i) if i.name == "Int32Array")
                        && n.arguments.len() == 1
                        && matches!(n.arguments[0].as_expression().map(strip), Some(Expression::NewExpression(inner))
                            if matches!(strip(&inner.callee), Expression::Identifier(i) if i.name == "SharedArrayBuffer")))
                && matches!(c.arguments[1].as_expression().map(strip), Some(Expression::NumericLiteral(n)) if n.value == 0.0)
                && matches!(c.arguments[2].as_expression().map(strip), Some(Expression::NumericLiteral(n)) if n.value == 0.0);
            if !fresh {
                return self.refuse(c.span, "Atomics.wait other than a sleep on a fresh buffer");
            }
            let ms = self.expr(c.arguments[3].as_expression().expect("checked above"));
            return returned(Ret::Str, format!("_js_sleep_ms({})", ms.code));
        }
        // J88-2: `JSON.stringify(value, replacer, space)`.
        if object == "JSON" && method == "stringify" && (2..=3).contains(&c.arguments.len()) {
            let Some(args) = self.args(&c.arguments, None, false) else {
                return Py::atom("None");
            };
            return Py::atom(format!("_js_json_stringify_with({})", args.join(", ")));
        }
        let Some(&(_, _, helper, min, max, ret)) = STATIC_CALLS
            .iter()
            .find(|(o, m, ..)| *o == object && *m == method)
        else {
            let construct = format!("builtin call {object}.{method}");
            return self.refuse(c.span, construct);
        };
        if c.arguments.len() < min || c.arguments.len() > max {
            let construct = format!("argument count for {object}.{method}");
            return self.refuse(c.span, construct);
        }
        // J87-3: `Math.max(...xs)` / `Math.min(...xs)` spread an array PROVEN to be a list (a
        // Python `*` over anything else, a dict's keys say, is not JS's iterator).
        if object == "Math" && (method == "max" || method == "min") {
            let mut codes = Vec::new();
            for arg in &c.arguments {
                match arg {
                    Argument::SpreadElement(spread) => {
                        let value = self.expr(&spread.argument);
                        if !value.is_list {
                            return self
                                .refuse(spread.span, "spread of a value not proven an array");
                        }
                        codes.push(format!("*{}", value.at(ATOM)));
                    }
                    other => {
                        let e = other.as_expression().expect("not a spread");
                        codes.push(self.expr(e).code);
                    }
                }
            }
            return returned(ret, format!("{helper}({})", codes.join(", ")));
        }
        // J103-UX3 (review 2, M3): `Array.from(items, mapFn)`'s mapFn is a callback as `.map`'s
        // is: an inline arrow or a module function by name, called with as many of (value,
        // index) as it declares (JS ignores the rest); any other value is refused, as there.
        let callback = (object == "Array" && method == "from").then_some(1);
        let Some(args) = self.args_py(&c.arguments, callback, false) else {
            return Py::atom("None");
        };
        // J103-U2: under a fact the argument's type proves (a `typeof x === 'number'` split,
        // RULES.md *J103-U2*), the helper's own first answer: a safe int (`int_`) is finite,
        // integral and its own `Math.trunc`; a float (`f64`) is finite exactly when
        // `math.isfinite` says so. Not for an optimistic argument, nor a spread.
        if let [x] = args.as_slice()
            && !x.top
            && x.is_num
            && x.is_double
            && !x.code.starts_with('*')
        {
            match helper {
                "_js_number_is_finite" | "_js_number_is_integer" if x.is_int && x.pure => {
                    return Py::boolean("True", ATOM);
                }
                "_js_number_is_finite" if x.is_f64 => {
                    return Py::boolean(format!("_js_math.isfinite({})", x.code), ATOM);
                }
                "_js_trunc" if x.is_int => {
                    return Py {
                        is_num: true,
                        is_double: true,
                        is_int: true,
                        pure: x.pure,
                        ..Py::new(x.code.clone(), x.prec)
                    };
                }
                _ => {}
            }
        }
        let args: Vec<String> = args.into_iter().map(|a| a.code).collect();
        // J90-P3: `Array.isArray(x)` is `_js_is_array`'s own test, inline (no call).
        if helper == "_js_is_array" && args.len() == 1 {
            return Py::boolean(format!("isinstance({}, list)", args[0]), ATOM);
        }
        // J90-P3: `Number.isInteger(x)`, `x` a name or an element read (evaluated twice, no
        // effect): a plain int a double holds exactly is `_js_number_is_integer`'s first answer
        // (True), inline; anything else asks it.
        if helper == "_js_number_is_integer"
            && args.len() == 1
            && c.arguments[0]
                .as_expression()
                .is_some_and(|e| self.twice_safe(e))
        {
            let x = &args[0];
            return Py::boolean(
                format!(
                    "(type({x}) is int and -2**53 <= {x} <= 2**53 or _js_number_is_integer({x}))"
                ),
                ATOM,
            );
        }
        // J103-UX2 (row c): `Object.hasOwn(x, 'k')`, `x` a name (read twice, no effect), `'k'` a
        // string literal: a plain object (`dict`) owns exactly its keys, `_js_object_has_own`'s
        // own answer for a `dict` and a `str` key, inline; anything else asks it.
        if helper == "_js_object_has_own"
            && args.len() == 2
            && is_name(&args[0])
            && c.arguments[1]
                .as_expression()
                .is_some_and(|e| matches!(strip(e), Expression::StringLiteral(_)))
        {
            let (x, k) = (&args[0], &args[1]);
            return Py::boolean(
                format!("({k} in {x} if type({x}) is dict else _js_object_has_own({x}, {k}))"),
                ATOM,
            );
        }
        returned(ret, format!("{helper}({})", args.join(", ")))
    }

    /// J90-P: the `x` of `Object.entries(x)` (`Object` the global), or of `f(x)` where `f` is a
    /// module `const` arrow `(v) => Object.entries(v)` no scope shadows.
    fn entries_source<'b, 'a>(&self, e: &'b Expression<'a>) -> Option<&'b Expression<'a>> {
        let Expression::CallExpression(c) = strip(e) else {
            return None;
        };
        let [arg] = c.arguments.as_slice() else {
            return None;
        };
        let arg = arg.as_expression()?;
        if c.optional {
            return None;
        }
        let ok = match strip(&c.callee) {
            Expression::StaticMemberExpression(m) => {
                !m.optional
                    && m.property.name == "entries"
                    && matches!(strip(&m.object), Expression::Identifier(o)
                        if o.name == "Object" && !self.is_local("Object"))
            }
            Expression::Identifier(f) => {
                self.entries_aliases.contains(f.name.as_str()) && !self.is_scoped(f.name.as_str())
            }
            _ => false,
        };
        ok.then_some(arg)
    }

    fn new_expr(&mut self, n: &NewExpression<'_>) -> Py {
        let Expression::Identifier(id) = strip(&n.callee) else {
            let construct = format!("new {}", self.text(n.callee.span()));
            return self.refuse(n.span, construct);
        };
        let name = id.name.as_str();
        if name == "Promise" && !self.is_local(name) {
            return self.refuse(n.span, PROMISE_REFUSAL);
        }
        if !self.is_scoped(name) {
            // J103-UM4: a class holding a parameter for its kept methods (`holder_params`).
            let held = self
                .class_key(name)
                .and_then(|k| self.ctx.holder_params.get(&k).cloned());
            self.allow_promise_args(name, &n.arguments, false, held.as_ref());
        }
        if name == "Float64Array" && !self.is_local(name) {
            return self.refuse(
                n.span,
                "new Float64Array anywhere but a const's initializer",
            );
        }
        let shadowed = self.scopes.iter().any(|s| s.contains(name));
        let class: Option<String> = if let Some(py) = self.classes.get(name).filter(|_| !shadowed) {
            Some(py.clone())
        } else if self.is_local(name) {
            None
        } else {
            match name {
                "Map" | "Set" => {
                    if n.arguments.len() > 1 {
                        return self.refuse(n.span, "argument count for new Map/Set");
                    }
                    // J90-P: `new Map(Object.entries(x))` (or through a module `const` arrow
                    // `(v) => Object.entries(v)`): the Map built from the object's own keys at
                    // once (`_js_map_entries`), not through the entries array it would discard.
                    if name == "Map"
                        && let Some(object) = n.arguments.first().and_then(|a| a.as_expression())
                        && let Some(source) = self.entries_source(object)
                    {
                        let source = self.expr(source);
                        // J91-1: `_js_map_entries` answers a `_JsMap` itself, or raises.
                        return Py {
                            is_map: true,
                            ..Py::atom(format!("_js_map_entries({})", source.code))
                        };
                    }
                    Some(if name == "Map" { "_JsMap" } else { "_JsSet" }.to_string())
                }
                // J86: the built-in Errors the codec throws.
                "Error" | "TypeError" | "RangeError" => {
                    if n.arguments.len() > 1 {
                        return self.refuse(n.span, "argument count for new Error");
                    }
                    Some(
                        match name {
                            "Error" => "_JsError",
                            "TypeError" => "_JsTypeError",
                            _ => "_JsRangeError",
                        }
                        .to_string(),
                    )
                }
                "RegExp" => return self.dynamic_regex(n),
                _ => match self.ctx.adapters.global(name) {
                    Some(adapter) if matches!(adapter.kind, AdapterKind::Class(_)) => {
                        self.imports
                            .entry(self.ctx.adapter_module.clone())
                            .or_default()
                            .insert(adapter.py_name.to_string());
                        Some(adapter.py_name.to_string())
                    }
                    _ => None,
                },
            }
        };
        let Some(class) = class else {
            let construct = format!("new {}", self.text(n.callee.span()));
            return self.refuse(n.span, construct);
        };
        let Some(lowered) = self.args_py(&n.arguments, None, false) else {
            return Py::atom("None");
        };
        let args: Vec<String> = lowered.iter().map(|a| a.code.clone()).collect();
        // J91-1 (#341): the builtin `Map` (not a compiled class or a local of that name, both
        // handled above) constructs a `_JsMap` itself, or raises.
        let builtin_map = name == "Map" && !shadowed && !self.classes.contains_key(name);
        let builtin_set = name == "Set" && !shadowed && !self.classes.contains_key(name);
        // J91-3 (#341): a Map or Set just made is `own`. One made empty holds nothing yet, so what
        // its entries are is vacuous (`Fact::top`); a Set made from a list proven `own` or a frozen
        // constant's elements, every one a `str`, holds exactly those `str`s (`_JsSet` keeps a
        // `str` item as itself). Anything else proves nothing of its contents.
        let made = (builtin_map && class == "_JsMap") || (builtin_set && class == "_JsSet");
        let elem = if !made {
            None
        } else if lowered.is_empty() {
            Some(Box::new(Fact::top()))
        } else if builtin_set
            && let [items] = lowered.as_slice()
            && items.top
        {
            // Optimistic while the items are.
            Some(Box::new(Fact::top()))
        } else if builtin_set
            && let [items] = lowered.as_slice()
            && items.is_list
            && items.elem.as_ref().is_some_and(|e| e.top || e.str_)
        {
            Some(Box::new(Fact::str_()))
        } else {
            None
        };
        Py {
            is_map: builtin_map && class == "_JsMap",
            own: made,
            elem,
            ..Py::atom(format!("{class}({})", args.join(", ")))
        }
    }

    /// `new RegExp(`...`)` (J86): a template literal whose every substitution is a whole `{n}`
    /// repeat count, so the pattern is checked against the whitelist grammar at compile time and
    /// only the count is supplied at run time (`_js_regexp_dynamic` checks it is an integer).
    fn dynamic_regex(&mut self, n: &NewExpression<'_>) -> Py {
        let template = match n.arguments.as_slice() {
            [arg] => match arg.as_expression().map(strip) {
                Some(Expression::TemplateLiteral(t)) => t,
                _ => return self.refuse(n.span, "new RegExp of anything but a template literal"),
            },
            _ => return self.refuse(n.span, "new RegExp with flags"),
        };
        let mut source = String::new();
        for (i, quasi) in template.quasis.iter().enumerate() {
            match quasi
                .value
                .cooked
                .and_then(|c| c.as_str().map(str::to_string))
            {
                Some(text) => source.push_str(&text),
                None => return self.refuse(quasi.span, "template escape"),
            }
            if i + 1 < template.quasis.len() {
                source.push(REGEX_HOLE);
            }
        }
        let translated = match translate_regex(&source) {
            Ok(pattern) => pattern,
            Err(why) => return self.refuse(n.span, why),
        };
        let mut parts = Vec::new();
        for (i, piece) in translated.split(REGEX_HOLE).enumerate() {
            if i > 0 {
                let value = self.expr(&template.expressions[i - 1]);
                parts.push(value.code);
            }
            parts.push(py_str(piece));
        }
        Py::atom(format!("_js_regexp_dynamic({})", parts.join(", ")))
    }

    /// J94-7P: a `replace` pattern argument's text and whether it is `g`: a regex literal with no
    /// flag or `g`, or a name bound to one in `regex_consts` and not shadowed here.
    fn regex_pattern(&self, arg: Option<&Argument<'_>>) -> Option<(String, bool)> {
        match arg.and_then(|a| a.as_expression()).map(strip)? {
            Expression::RegExpLiteral(r)
                if r.regex.flags.is_empty() || r.regex.flags == RegExpFlags::G =>
            {
                Some((
                    r.regex.pattern.text.to_string(),
                    r.regex.flags == RegExpFlags::G,
                ))
            }
            Expression::Identifier(id) if !self.is_scoped(id.name.as_str()) => {
                self.regex_consts.get(id.name.as_str()).cloned()
            }
            _ => None,
        }
    }

    fn regex(&mut self, r: &RegExpLiteral<'_>) -> Py {
        // J86: `g` is the one flag accepted (only `.replace` takes a `g` regex at run time).
        // J103-U6 (B6): and `i` on a pattern whose every literal is ASCII (`ascii_pattern`).
        let flags = r.regex.flags;
        let global = flags.contains(RegExpFlags::G);
        let ignore_case = flags.contains(RegExpFlags::I);
        if !flags.difference(RegExpFlags::G | RegExpFlags::I).is_empty() {
            return self.refuse(r.span, "regex flags other than g");
        }
        if ignore_case && !ascii_pattern(r.regex.pattern.text.as_str()) {
            return self.refuse(r.span, "regex flag i on a pattern that is not all ASCII");
        }
        let pattern = match translate_regex(r.regex.pattern.text.as_str()) {
            // J103-U6 (B6): `(?i)` under the `re.ASCII` every pattern is compiled with: Python
            // folds `a-z` and `A-Z` and nothing else, which is JS's non-`u` `/i` on a subject
            // matched against ASCII atoms (its Canonicalize keeps a non-ASCII unit off ASCII:
            // U+017F, U+0130, U+0131 and U+212A never match `s`, `i` or `k`).
            Ok(pattern) if ignore_case => format!("(?i){pattern}"),
            Ok(pattern) => pattern,
            Err(why) => return self.refuse(r.span, why),
        };
        let key = (pattern, global);
        let index = match self.regexes.iter().position(|p| *p == key) {
            Some(i) => i,
            None => {
                self.regexes.push(key);
                self.regexes.len() - 1
            }
        };
        // J91-3 (#341): a `g` literal is a `_JsGlobalRegExp` (`_JS_RE_<i>` is bound to one).
        Py {
            pure: true,
            is_regex: !global,
            is_gregex: global,
            ..Py::atom(format!("_JS_RE_{index}"))
        }
    }
}

// -------------------------------------------------------------------- J86: modules and classes

impl<'s> Lowerer<'s> {
    /// A value import: from a compiled module (`from .<module> import <names>`), or through the
    /// adapter seam (`adapters.rs`). Anything else is refused, naming the import.
    fn import(&mut self, i: &ImportDeclaration<'_>) {
        self.import_type_fields(i);
        if i.import_kind.is_type() {
            return;
        }
        let Some(spec) = i.source.value.as_str() else {
            self.refuse(i.span, "import specifier with a lone surrogate");
            return;
        };
        let Some(specifiers) = &i.specifiers else {
            self.refuse(i.span, "side-effect import");
            return;
        };
        let resolved = resolve_specifier(&self.ctx.path, spec);
        for specifier in specifiers {
            // J88-2: `import * as fs from 'node:fs'`: `fs.name(...)` is that module's adapter row.
            if let ImportDeclarationSpecifier::ImportNamespaceSpecifier(ns) = specifier
                && spec.starts_with("node:")
            {
                let local = ns.local.name.as_str();
                self.claim(local, local, ns.span);
                self.namespaces.insert(local.to_string(), spec.to_string());
                // J103-UM3: a namespace of a module with a registration adapter.
                if self.ctx.callback_adapters.keys().any(|(m, _)| m == spec) {
                    self.registers = true;
                }
                continue;
            }
            let ImportDeclarationSpecifier::ImportSpecifier(s) = specifier else {
                self.refuse(specifier.span(), "default or namespace import");
                continue;
            };
            if s.import_kind.is_type() {
                continue;
            }
            // J103-U6 (B5): `import { a as b }` binds `b` to what `a` names there: the Python
            // import `from .m import a as b` (`b` in Python spelling), every fact of `a` kept
            // under `b`. Not renamed: `imported` is `local`, and the import is `from .m import a`.
            let imported = s.imported.name();
            let imported = imported.as_str();
            let local = s.local.name.as_str();
            let compiled = resolved
                .as_ref()
                .and_then(|path| self.ctx.modules.get(path))
                .cloned();
            if let Some(module) = compiled {
                let Some((py, is_class)) = module.names.get(imported).cloned() else {
                    let construct = format!(
                        "import of {imported} from {spec}, which that module does not export"
                    );
                    self.refuse(s.span, construct);
                    continue;
                };
                // J103-UM5: a kept export is imported under its private name (the kept body):
                // awaited for real from a kept body, crossed into from a boundary.
                let kept = module.kept.get(imported).cloned();
                let (py, entry) = match &kept {
                    Some(k) if imported == local => (k.clone(), k.clone()),
                    Some(k) => {
                        let alias = kept_py_name(&py_name(local, true, false));
                        (alias.clone(), format!("{k} as {alias}"))
                    }
                    None => renamed_py(imported, local, py, is_class),
                };
                self.claim(local, &py, s.span);
                if let Some(path) = &resolved {
                    self.imported_from
                        .insert(local.to_string(), (path.clone(), imported.to_string()));
                    if kept.is_some() {
                        self.kept_callees.insert(local.to_string());
                        self.kept_imports.insert(local.to_string(), path.clone());
                    }
                }
                let cyclic = resolved
                    .as_ref()
                    .is_some_and(|path| self.ctx.cyclic_imports.contains(path));
                let into = if cyclic {
                    self.cyclic_py.insert(py.clone());
                    &mut self.late_imports
                } else {
                    &mut self.imports
                };
                into.entry(format!(".{}", module.py_module))
                    .or_default()
                    .insert(entry);
                self.globals.insert(local.to_string(), py.clone());
                if let Some(fact) = module.rets.get(imported) {
                    self.imported_rets.insert(local.to_string(), fact.clone());
                }
                if module.generators.contains(imported) {
                    self.generator_fns.insert(local.to_string());
                }
                if module.asyncs.contains(imported) {
                    self.async_fns.insert(local.to_string());
                }
                if is_class && module.error_classes.contains(imported) {
                    self.error_classes.insert(local.to_string());
                }
                if is_class {
                    self.classes.insert(local.to_string(), py);
                }
                continue;
            }
            match resolved
                .as_deref()
                .and_then(|path| self.ctx.adapters.import(path, imported))
            {
                Some(adapter) => {
                    let class =
                        !matches!(adapter.kind, AdapterKind::Function | AdapterKind::Constant);
                    let (py, entry) =
                        renamed_py(imported, local, adapter.py_name.to_string(), class);
                    self.claim(local, &py, s.span);
                    self.imports
                        .entry(self.ctx.adapter_module.clone())
                        .or_default()
                        .insert(entry);
                    self.globals.insert(local.to_string(), py.clone());
                    match adapter.kind {
                        AdapterKind::Class(_) => {
                            self.classes.insert(local.to_string(), py);
                        }
                        // J87-3: an adapter Error class a compiled class may extend.
                        AdapterKind::ErrorClass => {
                            self.classes.insert(local.to_string(), py);
                            self.error_classes.insert(local.to_string());
                        }
                        AdapterKind::Function => {
                            self.adapter_fns.insert(local.to_string());
                            // J103-UX2 (e5): its answer carries the TypeScript return type.
                            if let Some(path) = resolved.as_deref()
                                && let Some(d) = self
                                    .ctx
                                    .adapter_fn_decls
                                    .get(&(path.to_string(), imported.to_string()))
                            {
                                self.adapter_decls.insert(local.to_string(), d.clone());
                            }
                            // J103-UM3: a registration adapter an `[[async_callback]]` row names.
                            if let Some(path) = resolved.as_deref()
                                && let Some(params) = self
                                    .ctx
                                    .callback_adapters
                                    .get(&(path.to_string(), imported.to_string()))
                            {
                                self.callback_locals
                                    .insert(local.to_string(), params.clone());
                                self.registers = true;
                            }
                            if adapter.promise {
                                self.async_fns.insert(local.to_string());
                            }
                            // J103-UM1: an adapter an `[[async_kept]]` row names is an `async def`.
                            if let Some(path) = resolved.as_deref()
                                && self
                                    .ctx
                                    .kept_adapters
                                    .contains(&(path.to_string(), imported.to_string()))
                            {
                                self.kept_callees.insert(local.to_string());
                            }
                            if adapter.contract == Some(Contract::CompareCodepoints) {
                                self.codepoint_fns.insert(local.to_string());
                            }
                            if adapter.contract == Some(Contract::Str) {
                                self.str_fns.insert(local.to_string());
                            }
                            if adapter.contract == Some(Contract::Bool) {
                                self.bool_fns.insert(local.to_string());
                            }
                            if adapter.is(Some("node:crypto"), "createHash") {
                                self.hash_fns.insert(local.to_string());
                            }
                        }
                        AdapterKind::Constant => {}
                        // J89-4a: its methods dispatch in this module only.
                        AdapterKind::ImportedClass(methods) => {
                            self.classes.insert(local.to_string(), py);
                            self.imported_methods
                                .extend(methods.iter().map(|m| m.to_string()));
                        }
                    }
                }
                None => {
                    let construct = format!(
                        "import of {imported} from {spec}: no compiled module and no declared adapter"
                    );
                    self.refuse(s.span, construct);
                    // Bound anyway, so each use is not refused again as an unknown global.
                    self.globals
                        .insert(local.to_string(), py_name(local, true, false));
                }
            }
        }
    }

    /// J89-5: a type imported from a compiled module of the call (`import type { Fact }`,
    /// `import { type Pool }`) declares the data fields it declares there, under the local name. A
    /// type the module itself declares under that name keeps its own (TypeScript refuses both).
    fn import_type_fields(&mut self, i: &ImportDeclaration<'_>) {
        let Some(spec) = i.source.value.as_str() else {
            return;
        };
        let Some(specifiers) = &i.specifiers else {
            return;
        };
        let Some(module) = resolve_specifier(&self.ctx.path, spec)
            .as_ref()
            .and_then(|path| self.ctx.modules.get(path))
        else {
            return;
        };
        for specifier in specifiers {
            let ImportDeclarationSpecifier::ImportSpecifier(s) = specifier else {
                continue;
            };
            if !(i.import_kind.is_type() || s.import_kind.is_type()) {
                continue;
            }
            let imported = s.imported.name();
            let Some(fields) = module.type_fields.get(imported.as_str()) else {
                continue;
            };
            let local = s.local.name.to_string();
            if !self.types.fields.contains_key(&local) {
                self.types.fields.insert(local.clone(), fields.clone());
                self.types.data.insert(local);
            }
        }
    }

    /// `export { a, b }`: each a module-level name (declared or imported), exported as itself.
    /// J90-3: `export { a, type T } from './m.js'` (storage/index.ts): each value name imported
    /// as `import { a } from './m.js'` would import it (a compiled module of the call, or an
    /// adapter row), then exported. A renamed re-export, `export *`, and a name already bound here
    /// are refused. Another compiled module cannot import a name through the re-export (the
    /// re-exporting module's export table lists only what it declares): such an import is refused
    /// as one the module does not export.
    fn re_export(&mut self, e: &ExportFromDeclaration<'_>) {
        if e.with_clause.is_some() {
            self.refuse(e.span, "re-export with an import attribute");
            return;
        }
        let Some(spec) = e.source.value.as_str() else {
            self.refuse(e.span, "re-export specifier with a lone surrogate");
            return;
        };
        let resolved = resolve_specifier(&self.ctx.path, spec);
        for specifier in &e.specifiers {
            if specifier.export_kind.is_type() {
                continue;
            }
            let local = specifier.local.name();
            if specifier.exported.name() != local {
                self.refuse(specifier.span, "renamed re-export");
                continue;
            }
            let local = local.as_str();
            let compiled = resolved
                .as_ref()
                .and_then(|path| self.ctx.modules.get(path))
                .cloned();
            let py = if let Some(module) = compiled {
                let Some((py, _)) = module.names.get(local).cloned() else {
                    let construct = format!(
                        "re-export of {local} from {spec}, which that module does not export"
                    );
                    self.refuse(specifier.span, construct);
                    continue;
                };
                if module.kept.contains_key(local) {
                    self.refuse(specifier.span, KEPT_RE_EXPORT_REFUSAL);
                    continue;
                }
                let cyclic = resolved
                    .as_ref()
                    .is_some_and(|path| self.ctx.cyclic_imports.contains(path));
                let into = if cyclic {
                    self.cyclic_py.insert(py.clone());
                    &mut self.late_imports
                } else {
                    &mut self.imports
                };
                into.entry(format!(".{}", module.py_module))
                    .or_default()
                    .insert(py.clone());
                py
            } else if let Some(adapter) = resolved
                .as_deref()
                .and_then(|path| self.ctx.adapters.import(path, local))
            {
                let py = adapter.py_name.to_string();
                self.imports
                    .entry(self.ctx.adapter_module.clone())
                    .or_default()
                    .insert(py.clone());
                py
            } else {
                let construct = format!(
                    "re-export of {local} from {spec}: no compiled module and no declared adapter"
                );
                self.refuse(specifier.span, construct);
                continue;
            };
            self.claim(local, &py, specifier.span);
            if !self.exports.contains(&py) {
                self.exports.push(py);
            }
        }
    }

    fn export_list(&mut self, e: &ExportNamedDeclaration<'_>) {
        for specifier in &e.specifiers {
            if specifier.export_kind.is_type() {
                continue;
            }
            let local = specifier.local.name();
            if specifier.exported.name() != local {
                self.refuse(specifier.span, "renamed export");
                continue;
            }
            // J103-UM5: an imported kept export listed here would publish its private kept body.
            if self.kept_imports.contains_key(local.as_str()) {
                self.refuse(specifier.span, KEPT_RE_EXPORT_REFUSAL);
                continue;
            }
            match self.globals.get(local.as_str()) {
                Some(py) => {
                    if !self.exports.contains(py) {
                        self.exports.push(py.clone());
                    }
                }
                None => {
                    self.refuse(specifier.span, "export of a name this module does not bind");
                }
            }
        }
    }

    /// A class: a Python class over `_JsObject` (or `_JsError` for `extends Error`). Fields are
    /// initialised in declaration order at the start of `__init__` (after the base's, as JS does
    /// for a derived class), then the constructor body runs.
    fn class_decl(&mut self, c: &Class<'_>, out: &mut Vec<String>) {
        let start = out.len();
        self.class_decl_body(c, out);
        let lines = out.split_off(start);
        out.extend(hoist_closure_methods(lines));
        // J103-U4: a `[[python_args]]` row's docstring, set once the class exists: mypyc gives
        // every non-native class a filler `__doc__` after its body runs, so a docstring in the
        // body would hold only when interpreted.
        if let Some(id) = &c.id
            && let Some(Some(doc)) = self.ctx.python_args.get(id.name.as_str())
            && let Some(py) = self.classes.get(id.name.as_str())
        {
            out.push(String::new());
            out.push(String::new());
            out.push(format!("_js_class_doc({py}, {})", py_str(doc)));
        }
    }

    fn class_decl_body(&mut self, c: &Class<'_>, out: &mut Vec<String>) {
        let Some(id) = &c.id else {
            self.refuse(c.span, "anonymous class");
            return;
        };
        let name = self.classes[id.name.as_str()].clone();
        if !c.decorators.is_empty() {
            self.refuse(c.span, "decorator");
        }
        if c.r#abstract {
            self.refuse(c.span, "abstract class");
        }
        // J87-3: `extends` an Error class visible here (an adapter `ErrorClass` such as a host's
        // `AppError`, or one declared above) as well as `Error` itself.
        let error_base: Option<String> = match &c.heritage {
            None => None,
            Some(h) => match strip(&h.expression) {
                Expression::Identifier(base) if base.name == "Error" && !self.is_local("Error") => {
                    Some("_JsError".to_string())
                }
                // J94-8: not one imported through an import cycle, which is bound only after the
                // body (J90-2's late import), so the class statement would run before it exists.
                Expression::Identifier(base)
                    if self.error_classes.contains(base.name.as_str())
                        && !self.is_scoped(base.name.as_str())
                        && !self
                            .classes
                            .get(base.name.as_str())
                            .is_some_and(|py| self.cyclic_py.contains(py)) =>
                {
                    Some(self.classes[base.name.as_str()].clone())
                }
                other => {
                    self.refuse(other.span(), "extends anything but an Error class");
                    return;
                }
            },
        };
        // J103-U4: a class a `[[python_args]]` row names extends `Error` itself and is built on
        // `_JsPyArgsError`: CPython's `args`, `str()`, `repr()` and pickling for Python callers,
        // JS's `message` and `name` for compiled code.
        let python_args = self.ctx.python_args.get(id.name.as_str()).cloned();
        let error_base = match (&python_args, error_base) {
            (Some(_), Some(b)) if b == "_JsError" => Some("_JsPyArgsError".to_string()),
            (Some(_), other) => {
                self.refuse(
                    id.span,
                    "[[python_args]] class that does not extend Error itself",
                );
                other
            }
            (None, other) => other,
        };
        let is_error = error_base.is_some();
        if is_error {
            self.error_classes.insert(id.name.to_string());
        }
        let base = error_base.as_deref().unwrap_or("_JsObject");

        let mut fields: Vec<&PropertyDefinition<'_>> = Vec::new();
        let mut methods: Vec<&MethodDefinition<'_>> = Vec::new();
        let mut statics: Vec<&MethodDefinition<'_>> = Vec::new();
        let mut constructor: Option<&MethodDefinition<'_>> = None;
        let mut own: BTreeSet<String> = BTreeSet::new();
        let mut own_methods: BTreeSet<String> = BTreeSet::new();
        for element in &c.body.body {
            match element {
                ClassElement::PropertyDefinition(p) => {
                    if p.r#static || p.computed || p.declare || !p.decorators.is_empty() {
                        self.refuse(p.span, "static, computed or declared class field");
                        continue;
                    }
                    let Some(key) = self.member_name(&p.key, p.span, is_error) else {
                        continue;
                    };
                    own.insert(key);
                    fields.push(p);
                }
                ClassElement::MethodDefinition(m) => {
                    if m.computed || !m.decorators.is_empty() {
                        self.refuse(m.span, "static or computed method");
                        continue;
                    }
                    // J88-2: a static METHOD (not a getter, not a field) is a `@staticmethod`
                    // whose body has no `this`; it is not an own member of an instance.
                    if m.r#static {
                        if m.kind != MethodDefinitionKind::Method
                            || m.value.generator
                            || m.value.body.is_none()
                        {
                            self.refuse(m.span, "static or computed method");
                            continue;
                        }
                        statics.push(m);
                        continue;
                    }
                    // J103-C1: an async method is a plain method; its calls are awaited.
                    if m.value.generator {
                        self.refuse(m.span, "generator method");
                        continue;
                    }
                    if m.value.body.is_none() {
                        self.refuse(m.span, "method overload signature");
                        continue;
                    }
                    match m.kind {
                        // J103-U4: an Error subclass's constructor opens with `super(...)`.
                        MethodDefinitionKind::Constructor => {
                            constructor = Some(m);
                        }
                        MethodDefinitionKind::Method | MethodDefinitionKind::Get => {
                            let Some(key) = self.member_name(&m.key, m.span, is_error) else {
                                continue;
                            };
                            if !own.insert(key.clone()) {
                                self.refuse(m.span, "duplicate class member");
                                continue;
                            }
                            if m.kind == MethodDefinitionKind::Method {
                                own_methods.insert(key);
                            }
                            methods.push(m);
                        }
                        MethodDefinitionKind::Set => {
                            self.refuse(m.span, "setter");
                        }
                    }
                }
                other => {
                    self.refuse(other.span(), "class member");
                }
            }
        }

        let mut ctx = ClassCtx::default();
        ctx.members.extend(own.iter().cloned());
        ctx.methods.extend(own_methods.iter().cloned());
        if is_error {
            for member in ["message", "name", "toString"] {
                ctx.members.insert(member.to_string());
            }
            ctx.methods.insert("toString".to_string());
        }
        let saved = self.class_ctx.replace(ctx);
        // J103-UM4: the class's key, for its kept methods, its held fields and its dispatch.
        let class_key = format!("{}#{}", self.ctx.path, id.name);
        let saved_class = self.cur_class.replace(class_key.clone());

        let set = |names: &BTreeSet<String>| -> String {
            if names.is_empty() {
                "frozenset()".to_string()
            } else {
                let items: Vec<String> = names.iter().map(|n| py_str(n)).collect();
                format!("frozenset({{{}}})", items.join(", "))
            }
        };
        // J90-P7: every class ts2py writes is an ordinary Python class under mypyc too (its base,
        // `_JsObject` or an Error, is one, and `_js_object_get` reads its `__dict__`); the three
        // reflective lists are class attributes, so they say so.
        out.push("@_mypyc_attr(native_class=False)".to_string());
        out.push(format!("class {name}({base}):"));
        out.push(format!(
            "    _js_name: _ClassVar[str] = {}",
            py_str(id.name.as_str())
        ));
        out.push(format!(
            "    _js_own: _ClassVar[frozenset[str]] = {}",
            set(&own)
        ));
        out.push(format!(
            "    _js_own_methods: _ClassVar[frozenset[str]] = {}",
            set(&own_methods)
        ));
        // J103-UX (F1): the held fields, so a read the compiler cannot see (a computed key, a
        // helper's `o[key]`, `Object.values` over the instance) is refused at run time.
        let held: BTreeSet<String> = self
            .ctx
            .held_fields
            .iter()
            .filter(|(_, holders)| holders.contains(&class_key))
            .map(|(field, _)| field.clone())
            .collect();
        if !held.is_empty() {
            out.push(format!(
                "    _js_held: _ClassVar[frozenset[str]] = {}",
                set(&held)
            ));
        }

        // __init__: base, then fields, then the constructor body.
        if !fields.is_empty() || constructor.is_some() || !is_error {
            out.push(String::new());
            let (params, locals, body): (Vec<(String, String)>, HashSet<String>, &[Statement<'_>]) =
                match constructor {
                    Some(ctor) => {
                        let names = self.params(&ctor.value.params);
                        let mut locals: HashSet<String> =
                            names.iter().map(|(src, _)| src.clone()).collect();
                        let statements: &[Statement<'_>] = ctor
                            .value
                            .body
                            .as_ref()
                            .map_or(&[], |b| b.statements.as_slice());
                        let mut stack = vec![locals.clone()];
                        self.collect_block(statements, &mut stack, &mut locals);
                        (names, locals, statements)
                    }
                    None => (Vec::new(), HashSet::new(), &[]),
                };
            // J103-U4: an Error subclass's constructor: `super(...)` is its first statement, and
            // the only `super` (ES2022 order: the base constructor, then the class's fields, then
            // the rest of the body). `opening` is that statement, `body` the rest.
            let (opening, body): (&[Statement<'_>], &[Statement<'_>]) = match constructor {
                Some(ctor) if is_error => {
                    if body.first().is_some_and(opens_with_super) {
                        (&body[..1], &body[1..])
                    } else {
                        self.refuse(
                            ctor.span,
                            "constructor in a class that extends Error whose first statement is not super(...)",
                        );
                        (&[], body)
                    }
                }
                _ => (&[], body),
            };
            // J103-U4: a `[[python_args]]` class's constructor passes its parameters to `super`
            // unchanged; Python's `__init__` takes any arguments, as `Exception`'s does.
            let forwards = match (constructor, &python_args) {
                (Some(ctor), Some(_)) => {
                    let ok = super_forwards(opening, &ctor.value.params);
                    if !ok && !opening.is_empty() {
                        self.refuse(
                            ctor.span,
                            "super(...) in a [[python_args]] class that does not pass the constructor's parameters on unchanged",
                        );
                    }
                    ok
                }
                _ => false,
            };
            let mut signature = vec!["self".to_string()];
            signature.extend(params.iter().map(|(_, py)| py.clone()));
            // Extra constructor arguments are ignored in JS. G7-1 (J95-X): a parameter spelled `_`
            // (`constructor(_: number, b: number)`) takes the name they are caught in, so they go to
            // `*_js_extra`, as an arrow callback's do; `def __init__(self, _, b, *_)` would not import.
            if params.iter().any(|(_, py)| py == "_") {
                signature.push("*_js_extra".to_string());
            } else {
                signature.push("*_".to_string());
            }
            if is_error && constructor.is_none() {
                out.push("    def __init__(self, *args):".to_string());
                out.push(format!("        {base}.__init__(self, *args)"));
            } else if forwards {
                out.push("    def __init__(self, *_js_args):".to_string());
                // J103-UX2 (row d): an instance built by a plain call (no attribute yet; `args`
                // are the call's, as `BaseException.__new__` stored them) of a COMPILED class
                // (listed in `_JS_PY_ARGS_NAMES` with its JS name: this class or a generated
                // subclass), or of a hand-written Python subclass none of whose own classes
                // defines a key written here (`_js_py_args_plain`, read live), takes one frame:
                // `message` and the body's `this.k = <new.target.name or a string>` written
                // straight into `__dict__`, in the order the steps below write them.
                // `_js_user_defines` is false for each key there, a new instance is never
                // frozen, and `Exception.__init__` would store the same `args` again.
                if fields.is_empty()
                    && let Some(writes) = python_args_fast_writes(body)
                {
                    let mut keys = vec![py_str("message")];
                    keys.extend(writes.iter().map(|(k, _)| py_str(k)));
                    out.push("        _js_d = self.__dict__".to_string());
                    out.push("        _js_t = type(self)".to_string());
                    out.push("        _js_n = _JS_PY_ARGS_NAMES.get(_js_t)".to_string());
                    out.push("        if _js_n is None:".to_string());
                    out.push(format!(
                        "            _js_n = _js_py_args_plain(_js_t, ({},))",
                        keys.join(", ")
                    ));
                    out.push(
                        "        if _js_n is not None and not _js_d and self.args == _js_args:"
                            .to_string(),
                    );
                    out.push("            if _js_args:".to_string());
                    out.push("                _js_m = _js_args[0]".to_string());
                    // J103-UX3 (B2): `_js_py_args_message` answers `None` for a first argument
                    // whose `String()` would walk it or call into it: no `message` is written
                    // (`_JsPyArgsMessage` makes it at its first read).
                    out.push("                if type(_js_m) is not str:".to_string());
                    out.push("                    _js_m = _js_py_args_message(_js_m)".to_string());
                    out.push("                if _js_m is not None:".to_string());
                    out.push("                    _js_d[\"message\"] = _js_m".to_string());
                    for (key, value) in writes {
                        out.push(format!("            _js_d[{}] = {value}", py_str(&key)));
                    }
                    out.push("            return".to_string());
                }
                out.push(format!("        {base}.__init__(self, *_js_args)"));
            } else {
                out.push(format!("    def __init__({}):", signature.join(", ")));
            }
            let owner = constructor.map_or(c.span.start, |ctor| ctor.span.start);
            self.push_scope(locals, owner);
            self.rets.push(None);
            let saved_ctor = self.ctor.replace((self.rets.len(), is_error));
            let saved_python_args_ctor =
                std::mem::replace(&mut self.python_args_ctor, python_args.is_some());
            // J103-U4: where a forwarding constructor binds the parameters its body reads.
            let bind_at = out.len();
            if let Some(ctor) = constructor {
                self.bind_params(&ctor.value.params, &[]);
                if !forwards {
                    self.param_defaults(&ctor.value.params, 2, out);
                    self.hoist_params(&ctor.value.params, 2, out);
                    self.super_base = Some(base.to_string());
                    self.block(opening, 2, out);
                    self.super_base = None;
                }
            }
            for field in &fields {
                let key = property_key_name(&field.key).expect("checked by member_name");
                let value = match &field.value {
                    Some(init) => self.expr(init).code,
                    // ES2022 class fields: a declared field is an own property holding undefined.
                    None => "_JS_UNDEFINED".to_string(),
                };
                out.push(format!("        self.{key} = {value}"));
            }
            self.block(body, 2, out);
            if forwards {
                let after = out[bind_at..].join("\n");
                let reads: Vec<String> = params
                    .iter()
                    .enumerate()
                    .filter(|(_, (_, py))| mentions(&after, py))
                    .map(|(at, (_, py))| {
                        format!(
                            "        {py} = _js_args[{at}] if len(_js_args) > {at} else _JS_UNDEFINED"
                        )
                    })
                    .collect();
                out.splice(bind_at..bind_at, reads);
            }
            if fields.is_empty()
                && body.is_empty()
                && opening.is_empty()
                && !forwards
                && !(is_error && constructor.is_none())
            {
                out.push("        pass".to_string());
            }
            self.ctor = saved_ctor;
            self.python_args_ctor = saved_python_args_ctor;
            self.rets.pop();
            self.pop_scope();
        }

        for m in methods {
            let key = property_key_name(&m.key).expect("checked by member_name");
            let f = &m.value;
            let statements: &[Statement<'_>] =
                f.body.as_ref().map_or(&[], |b| b.statements.as_slice());
            let names = self.params(&f.params);
            let mut locals: HashSet<String> = names.iter().map(|(src, _)| src.clone()).collect();
            let mut stack = vec![locals.clone()];
            self.collect_block(statements, &mut stack, &mut locals);
            self.push_scope(locals, m.span.start);
            self.rets.push(None);
            self.bind_params(&f.params, &[]);
            // J103-UM4: the mode a method row gives it. A kept method is an `async def` whose
            // every `await` is a real one (it runs work at once: a host or a kept function may
            // await it beside other work); a boundary method stays a `def` and crosses into a
            // kept one through `_js_run_sync`.
            let row = (class_key.clone(), key.clone());
            let mode = if m.kind != MethodDefinitionKind::Method || !f.r#async {
                AsyncMode::Erased
            } else if self.ctx.kept_methods.contains(&row) {
                AsyncMode::Kept
            } else if self.ctx.boundary_methods.contains(&row) {
                AsyncMode::Boundary
            } else {
                AsyncMode::Erased
            };
            let saved_fn = self
                .cur_fn
                .replace((format!("{}.{key}", id.name), f.r#async));
            let saved_async = (self.async_fn, self.async_concurrent, self.in_kept_method);
            self.promise_locals.clear();
            self.unconsumed.clear();
            self.kept_locals.clear();
            self.host_arrows.clear();
            if mode != AsyncMode::Erased {
                self.async_fn = Some((mode, self.rets.len(), self.lambda_caps.len(), 0));
            }
            self.async_concurrent = mode == AsyncMode::Kept;
            self.in_kept_method = mode == AsyncMode::Kept;
            out.push(String::new());
            if m.kind == MethodDefinitionKind::Get {
                if !names.is_empty() {
                    self.refuse(m.span, "getter with parameters");
                }
                out.push("    @property".to_string());
            }
            let mut signature = vec!["self".to_string()];
            signature.extend(names.iter().map(|(_, py)| py.clone()));
            // J90-P7: mypyc compiles a property only with a return annotation.
            let returns = if m.kind == MethodDefinitionKind::Get {
                " -> object"
            } else {
                ""
            };
            let (def, py) = if mode == AsyncMode::Kept {
                ("async def", self.method_py(&key))
            } else {
                ("def", key.clone())
            };
            out.push(format!(
                "    {def} {py}({}){returns}:",
                signature.join(", ")
            ));
            let method_def_at = out.len() - 1;
            self.param_defaults(&f.params, 2, out);
            self.hoist_params(&f.params, 2, out);
            self.block(statements, 2, out);
            if !ends_in_exit(statements) {
                out.push("        return _JS_UNDEFINED".to_string());
            }
            // J103-UM4: a row is held to what the body does, as a function's is.
            if let Some((_, _, _, 0)) = self.async_fn
                && mode != AsyncMode::Erased
            {
                let construct = if mode == AsyncMode::Kept {
                    "async_kept row for a method that needs no event loop"
                } else {
                    "async_boundary row for a method that awaits no kept function or method"
                };
                self.refuse(m.span, construct);
            }
            if mode == AsyncMode::Kept {
                self.unobserved_at_end();
            }
            // J103-UM5: the public name of a kept public method of an exported class, when its
            // row keeps one: a sync `def` crossing into the private kept body.
            if mode == AsyncMode::Kept && self.ctx.public_kept.get(&row) == Some(&true) {
                let wrapper = sync_wrapper(&out[method_def_at], &py, &key, "    ");
                out.extend(wrapper.into_iter().skip(1));
            }
            (self.async_fn, self.async_concurrent, self.in_kept_method) = saved_async;
            self.cur_fn = saved_fn;
            self.rets.pop();
            self.pop_scope();
        }
        // J88-2: static methods, lowered with no class context (so `this` is refused).
        let instance_ctx = self.class_ctx.take();
        for m in statics {
            let key = match self.member_name(&m.key, m.span, is_error) {
                Some(key) => key,
                None => continue,
            };
            let f = &m.value;
            let statements: &[Statement<'_>] =
                f.body.as_ref().map_or(&[], |b| b.statements.as_slice());
            let names = self.params(&f.params);
            let mut locals: HashSet<String> = names.iter().map(|(src, _)| src.clone()).collect();
            let mut stack = vec![locals.clone()];
            self.collect_block(statements, &mut stack, &mut locals);
            self.push_scope(locals, m.span.start);
            self.rets.push(None);
            self.bind_params(&f.params, &[]);
            out.push(String::new());
            out.push("    @staticmethod".to_string());
            out.push(format!("    def {key}({}):", join_params(&names)));
            self.param_defaults(&f.params, 2, out);
            self.hoist_params(&f.params, 2, out);
            self.block(statements, 2, out);
            if !ends_in_exit(statements) {
                out.push("        return _JS_UNDEFINED".to_string());
            }
            self.rets.pop();
            self.pop_scope();
        }
        drop(instance_ctx);
        self.class_ctx = saved;
        self.cur_class = saved_class;
    }

    /// A class member's name, which is also its Python attribute: a plain identifier that is not a
    /// Python keyword, not `_`-prefixed (the runtime's own attributes are), and for an Error
    /// subclass not one of the attributes Python's exceptions already carry.
    fn member_name(&mut self, key: &PropertyKey<'_>, span: Span, is_error: bool) -> Option<String> {
        let Some(name) = property_key_name(key) else {
            self.refuse(span, "class member key");
            return None;
        };
        if is_py_keyword(&name)
            || name.starts_with('_')
            || (is_error && matches!(name.as_str(), "args" | "with_traceback" | "add_note"))
        {
            let construct = format!("class member named {name}");
            self.refuse(span, construct);
            return None;
        }
        Some(name)
    }

    /// `this.<name>` inside a class: the attribute, which the class (or Error) must declare.
    /// Whether `object.name` names a method (J86-R finding 3). On `this` the class decides
    /// exactly; on any other receiver the name does (`JS_METHOD_NAMES`, `METHODS`, every class).
    fn is_method_name(&self, object: &Expression<'_>, name: &str) -> bool {
        if let Expression::ThisExpression(_) = strip(object) {
            return self
                .class_ctx
                .as_ref()
                .is_some_and(|class| class.methods.contains(name));
        }
        JS_METHOD_NAMES.contains(&name)
            || METHODS.iter().any(|(m, ..)| *m == name)
            || match &self.ctx.read_methods {
                // J103-U5 (row 4): scoped to the classes that can reach this module by import.
                Some(names) => names.contains(name),
                None => self.ctx.class_methods.contains(name),
            }
    }

    fn this_member(&mut self, name: &str, span: Span) -> Py {
        let declared = self
            .class_ctx
            .as_ref()
            .map(|class| class.members.contains(name));
        match declared {
            None => self.refuse(span, "this outside a class"),
            Some(false) => {
                let construct = format!("this.{name} for a member the class does not declare");
                self.refuse(span, construct)
            }
            Some(true) => Py::atom(format!("self.{name}")),
        }
    }

    /// The Python class an `instanceof` right-hand side names, if it is a compiled class or one of
    /// the built-in Errors.
    fn class_ref(&mut self, e: &Expression<'_>) -> Option<String> {
        let Expression::Identifier(id) = strip(e) else {
            return None;
        };
        let name = id.name.as_str();
        if self.scopes.iter().any(|s| s.contains(name)) {
            return None;
        }
        if let Some(py) = self.classes.get(name) {
            return Some(py.clone());
        }
        match name {
            "Error" if !self.is_local(name) => Some("_JsError".to_string()),
            "TypeError" if !self.is_local(name) => Some("_JsTypeError".to_string()),
            "RangeError" if !self.is_local(name) => Some("_JsRangeError".to_string()),
            _ => None,
        }
    }

    /// `throw new X(...)` with X a class or a built-in Error: raised as itself.
    fn is_error_construction(&mut self, e: &Expression<'_>) -> bool {
        match strip(e) {
            Expression::NewExpression(n) => {
                let class = self.class_ref(&n.callee);
                class.is_some()
            }
            _ => false,
        }
    }

    // ---------------------------------------------------------------- J86: closures

    /// J88-2: an arrow used as a value: a loose nested `def` emitted before the statement.
    fn hoisted_arrow(&mut self, a: &ArrowFunctionExpression<'_>) -> Py {
        // J103-UM2: an async arrow is a value only where `callback` takes it.
        // J103-UM3: or where a registration adapter takes a host callback.
        if a.r#async && self.callback_slots.contains(&a.span) {
            return self.host_callback(a);
        }
        if a.r#async && self.wrong_slots.contains(&a.span) {
            return self.refuse(a.span, HOST_CALLBACK_SLOT_REFUSAL);
        }
        if a.r#async {
            let construct = if self.in_kept() {
                KEPT_ASYNC_ARROW_REFUSAL.to_string()
            } else {
                self.keep_hint(ASYNC_ARROW_REFUSAL)
            };
            return self.refuse(a.span, construct);
        }
        if self.in_callback > 0 || self.scopes.is_empty() {
            return self.refuse(a.span, "arrow function outside a callback argument");
        }
        let name = format!("_js_fn{}", self.tmp);
        self.tmp += 1;
        let mut lines = Vec::new();
        let indent = self.cur_indent;
        let returns = self.nested_def_with(&name, a, indent, &mut lines, true);
        self.pre.extend(lines);
        // J103-U3: what its calls return, for the `.map` it is the callback of.
        Py {
            returns: returns.map(Box::new),
            ..Py::atom(name)
        }
    }

    /// `const f = (...) => ...` inside a function: a nested `def`, which closes over the enclosing
    /// function's locals as the arrow does; one it assigns is declared `nonlocal`. Refused inside
    /// a loop, where JS gives each iteration its own binding and Python would share one.
    fn nested_def(
        &mut self,
        name: &str,
        a: &ArrowFunctionExpression<'_>,
        indent: usize,
        out: &mut Vec<String>,
    ) {
        self.nested_def_with(name, a, indent, out, false);
    }

    /// `loose` (J88-2, an arrow used as a value): every parameter defaults to `undefined`.
    /// All arrows swallow extra arguments, including those bound to a local `const`.
    fn nested_def_with(
        &mut self,
        name: &str,
        a: &ArrowFunctionExpression<'_>,
        indent: usize,
        out: &mut Vec<String>,
        loose: bool,
    ) -> Option<Fact> {
        // J103-UM2: an async arrow is an `async def` only in a kept function.
        // J103-UM3: or as a host callback, or held in a const for one.
        let host = std::mem::take(&mut self.host_async);
        if a.r#async && !self.in_kept() && !host {
            let construct = self.keep_hint(ASYNC_ARROW_REFUSAL);
            self.refuse(a.span, construct);
            return None;
        }
        if self.breaks.contains(&BreakTarget::Loop) {
            self.refuse(a.span, "function defined inside a loop");
            return None;
        }
        let mut names = self.params(&a.params);
        if loose {
            for (_, py) in names.iter_mut() {
                if !py.ends_with("=_JS_UNDEFINED") {
                    py.push_str("=_JS_UNDEFINED");
                }
            }
        }
        let mut locals: HashSet<String> = names.iter().map(|(src, _)| src.clone()).collect();
        if let ArrowFunctionBody::FunctionBody(body) = &a.body {
            let mut stack = vec![locals.clone()];
            self.collect_block(&body.statements, &mut stack, &mut locals);
        }
        self.push_scope(locals, a.span.start);
        self.rets.push(None);
        self.ret_facts.push((self.rets.len(), None));
        // J103-UM2: an async arrow's body is a kept body that runs work at once, with its own
        // promise locals.
        let saved_async = (self.async_fn, self.async_concurrent);
        let saved_unconsumed = std::mem::take(&mut self.unconsumed);
        if a.r#async {
            self.async_fn = Some((AsyncMode::Kept, self.rets.len(), self.lambda_caps.len(), 0));
            self.async_concurrent = true;
        }
        self.bind_params(&a.params, &[]);
        self.defs.push((self.scopes.len() - 1, BTreeSet::new()));
        let saved_breaks = std::mem::take(&mut self.breaks);
        let saved_generator = std::mem::replace(&mut self.in_generator, false);
        let mut body_out = Vec::new();
        self.param_defaults(&a.params, indent + 1, &mut body_out);
        self.hoist_params(&a.params, indent + 1, &mut body_out);
        match &a.body {
            ArrowFunctionBody::FunctionBody(body) => {
                self.block(&body.statements, indent + 1, &mut body_out);
                if !ends_in_exit(&body.statements) {
                    body_out.push(format!("{}return _JS_UNDEFINED", pad(indent + 1)));
                    self.observe_return(Fact {
                        is_undef: true,
                        ..Fact::default()
                    });
                }
            }
            other => {
                let expr = other
                    .as_expression()
                    .expect("an arrow body is a block or an expression");
                let value = self.expr(expr);
                self.observe_return(value.fact());
                body_out.push(format!("{}return {}", pad(indent + 1), value.code));
            }
        }
        if a.r#async {
            self.unobserved_at_end();
        }
        self.unconsumed = saved_unconsumed;
        (self.async_fn, self.async_concurrent) = saved_async;
        // J103-U3: the meet of its returns (a body that only throws returns nothing: no fact).
        let (_, returns) = self.ret_facts.pop().expect("pushed above");
        self.breaks = saved_breaks;
        self.in_generator = saved_generator;
        let (_, nonlocals) = self.defs.pop().expect("pushed above");
        self.rets.pop();
        self.pop_scope();
        let params = join_params(&names);
        // Use the reserved prefix so a source parameter named `_` cannot collide.
        let signature = if params.is_empty() {
            "*_js_extra".to_string()
        } else {
            format!("{params}, *_js_extra")
        };
        let def = if a.r#async { "async def" } else { "def" };
        out.push(format!("{}{def} {name}({signature}):", pad(indent)));
        if !nonlocals.is_empty() {
            let names: Vec<String> = nonlocals.iter().map(|n| py_name(n, false, false)).collect();
            out.push(format!("{}nonlocal {}", pad(indent + 1), names.join(", ")));
        }
        out.extend(body_out);
        returns.filter(|f| !f.top)
    }

    /// An assignment target that is a name: it must be a local (a module-level binding is a
    /// `const` or an import, both read-only in JS); one that belongs to an enclosing function is
    /// noted for `nonlocal`.
    fn local_target(&mut self, name: &str, span: Span) -> Py {
        let Some(index) = self.scopes.iter().rposition(|s| s.contains(name)) else {
            // J89-2: a module-level `let`, assigned from a module function: declared `global`
            // there. From a nested function it is refused (it would need `global` in a closure,
            // which is not worth a rule while no source does it).
            if self.module_lets.contains(name)
                && self.defs.is_empty()
                && let Some(writes) = self.global_writes.last_mut()
            {
                writes.insert(name.to_string());
                return Py::atom(self.globals[name].clone());
            }
            return self.refuse(span, "assignment to a module-level name");
        };
        if let Some((start, nonlocals)) = self.defs.last_mut()
            && index < *start
        {
            nonlocals.insert(name.to_string());
        }
        // J87: an assignment rebinds the name, so its UTF-16 view may not be hoisted; a compound
        // assignment reads the target first, so it carries the binding's facts.
        if let Some(key) = self.var_key(name) {
            self.observed
                .assign_spans
                .entry(key.clone())
                .or_default()
                .insert(span.start);
            self.observed.assigned.insert(key);
        }
        let target = Py::atom(py_name(name, false, false));
        self.with_binding_facts(name, target)
    }

    /// The value of `target = right` or `target op= right`.
    fn assigned_value(
        &mut self,
        op: Option<BinaryOperator>,
        target: Py,
        right: &Expression<'_>,
    ) -> Py {
        let value = self.expr(right);
        match op {
            None => value,
            Some(op) => arith(op, target, value),
        }
    }

    // ---------------------------------------------------------------- J86: destructuring

    /// `const [a, , b] = e`: through the iterator (`_js_destructure`), so a string gives code points,
    /// a short array reads `undefined`, and `null` is a TypeError.
    fn array_pattern_decl(
        &mut self,
        a: &ArrayPattern<'_>,
        init: Option<&Expression<'_>>,
        span: Span,
        indent: usize,
        out: &mut Vec<String>,
    ) {
        let Some(init) = init else {
            self.refuse(span, "destructuring declaration without initializer");
            return;
        };
        if a.rest.is_some() {
            self.refuse(a.span, "destructuring rest element");
            return;
        }
        // J103-U5: each element of a declared tuple is declared its element type.
        if let Some(tuple) = self.decl_of(init).tuple {
            for (element, decl) in a.elements.iter().zip(tuple) {
                if let Some(BindingPattern::BindingIdentifier(id)) = element {
                    self.declare_decl(id.name.as_str(), decl);
                }
            }
        }
        let mut names = Vec::new();
        for element in &a.elements {
            match element {
                Some(BindingPattern::BindingIdentifier(id)) => {
                    names.push(py_name(id.name.as_str(), false, false))
                }
                None => names.push("_".to_string()),
                Some(other) => {
                    self.refuse(other.span(), "nested or defaulted destructuring");
                    return;
                }
            }
        }
        if names.iter().all(|n| n == "_") {
            self.refuse(a.span, "destructuring that binds nothing");
            return;
        }
        let value = self.expr(init);
        let sources: Vec<Option<&str>> = a
            .elements
            .iter()
            .map(|e| match e {
                Some(BindingPattern::BindingIdentifier(id)) => Some(id.name.as_str()),
                _ => None,
            })
            .collect();
        let line = self.destructured(&names, &sources, value);
        out.push(format!("{}{line}", pad(indent)));
    }

    /// J87: `<names> = <value>` through the iterator, binding each name to what the value proves of
    /// its position; a fresh array of exactly that many items unpacks directly.
    fn destructured(&mut self, names: &[String], sources: &[Option<&str>], value: Py) -> String {
        let tuple = value.tuple.clone();
        for (i, source) in sources.iter().enumerate() {
            if let Some(source) = source {
                let fact = if value.top {
                    Fact::top()
                } else {
                    tuple
                        .as_ref()
                        .and_then(|t| t.get(i).cloned())
                        .unwrap_or_default()
                };
                self.bind(source, fact);
            }
        }
        match tuple {
            Some(t) if t.len() == names.len() && names.len() > 1 => {
                format!("{} = {}", names.join(", "), value.code)
            }
            _ => format!(
                "{} = _js_destructure({}, {})",
                unpack_target(names),
                value.code,
                names.len()
            ),
        }
    }

    /// `const { a, b: c } = e`: one `_js_get` per property (a TypeError on `null`/`undefined`).
    fn object_pattern_decl(
        &mut self,
        o: &ObjectPattern<'_>,
        init: Option<&Expression<'_>>,
        span: Span,
        indent: usize,
        out: &mut Vec<String>,
    ) {
        let Some(init) = init else {
            self.refuse(span, "destructuring declaration without initializer");
            return;
        };
        if o.rest.is_some() || o.properties.is_empty() {
            self.refuse(
                o.span,
                "object destructuring with a rest element or nothing to bind",
            );
            return;
        }
        let value = self.expr(init);
        let source = if value.pure {
            value.code
        } else {
            let tmp = format!("_js_obj{}", self.tmp);
            self.tmp += 1;
            out.push(format!("{}{tmp} = {}", pad(indent), value.code));
            tmp
        };
        for property in &o.properties {
            let (Some(key), false, BindingPattern::BindingIdentifier(id)) = (
                property_key_name(&property.key),
                property.computed,
                &property.value,
            ) else {
                self.refuse(property.span, "nested, computed or defaulted destructuring");
                continue;
            };
            // J103-C1: an async member taken out of its object would be called unseen.
            if self.ctx.async_members.contains(&key) {
                self.refuse(property.span, ASYNC_MEMBER_REFUSAL);
                continue;
            }
            self.bind(id.name.as_str(), Fact::default());
            out.push(format!(
                "{}{} = _js_get({source}, {})",
                pad(indent),
                py_name(id.name.as_str(), false, false),
                py_str(&key)
            ));
        }
    }

    /// `[a, b] = e` (an expression statement): as the declaration, into existing locals.
    fn array_assignment(
        &mut self,
        t: &ArrayAssignmentTarget<'_>,
        right: &Expression<'_>,
        indent: usize,
        out: &mut Vec<String>,
    ) {
        if t.rest.is_some() {
            self.refuse(t.span, "destructuring rest element");
            return;
        }
        let mut names = Vec::new();
        let mut sources: Vec<Option<&str>> = Vec::new();
        for element in &t.elements {
            match element {
                Some(AssignmentTargetMaybeDefault::AssignmentTargetIdentifier(id)) => {
                    let target = self.local_target(id.name.as_str(), id.span);
                    names.push(target.code);
                    sources.push(Some(id.name.as_str()));
                }
                None => {
                    names.push("_".to_string());
                    sources.push(None);
                }
                Some(other) => {
                    self.refuse(other.span(), "destructuring assignment target");
                    return;
                }
            }
        }
        let value = self.expr(right);
        let line = self.destructured(&names, &sources, value);
        out.push(format!("{}{line}", pad(indent)));
    }

    // ---------------------------------------------------------------- J86: switch

    /// `switch` as an if-chain over `===` on the discriminant, evaluated once. Every case group must
    /// end its body (return, throw, or a trailing `break`, which is dropped); a case that falls
    /// into the next one other than by being empty is refused, and so is a `default` that is not
    /// last.
    fn switch(&mut self, sw: &SwitchStatement<'_>, indent: usize, out: &mut Vec<String>) {
        let p = pad(indent);
        let discriminant = self.expr(&sw.discriminant);
        let subject = if discriminant.pure && discriminant.prec == ATOM {
            discriminant
        } else {
            let tmp = format!("_js_switch{}", self.tmp);
            self.tmp += 1;
            out.push(format!("{p}{tmp} = {}", discriminant.code));
            Py {
                pure: true,
                is_bool: discriminant.is_bool,
                is_num: discriminant.is_num,
                is_double: discriminant.is_double,
                is_str: discriminant.is_str,
                ..Py::atom(tmp)
            }
        };
        let mut pending: Vec<&Expression<'_>> = Vec::new();
        let mut first = true;
        let count = sw.cases.len();
        for (index, case) in sw.cases.iter().enumerate() {
            let Some(test) = &case.test else {
                if index + 1 != count || !pending.is_empty() {
                    self.refuse(
                        case.span,
                        "default that is not the last, separate switch case",
                    );
                    return;
                }
                if first {
                    // A switch with only a default: its body runs unconditionally.
                    self.case_body(&case.consequent, case.span, indent, out);
                } else {
                    out.push(format!("{p}else:"));
                    self.case_body(&case.consequent, case.span, indent + 1, out);
                }
                return;
            };
            pending.push(test);
            if case.consequent.is_empty() {
                if index + 1 == count {
                    self.refuse(case.span, "empty last switch case");
                }
                continue;
            }
            let mut tests = Vec::new();
            for test in std::mem::take(&mut pending) {
                let value = self.expr(test);
                tests.push(
                    self.strict_eq_py(subject.clone(), value, test, false)
                        .at(OR + 1),
                );
            }
            let keyword = if first { "if" } else { "elif" };
            first = false;
            out.push(format!("{p}{keyword} {}:", tests.join(" or ")));
            self.case_body(&case.consequent, case.span, indent + 1, out);
        }
    }

    fn case_body(
        &mut self,
        body: &[Statement<'_>],
        span: Span,
        indent: usize,
        out: &mut Vec<String>,
    ) {
        let statements = match body.last() {
            Some(Statement::BreakStatement(b)) if b.label.is_none() => &body[..body.len() - 1],
            _ if ends_in_exit(body) => body,
            _ => {
                self.refuse(span, "switch case that falls through");
                return;
            }
        };
        self.breaks.push(BreakTarget::Switch);
        let start = out.len();
        for s in statements {
            self.stmt(s, indent, out);
        }
        if out.len() == start {
            out.push(format!("{}pass", pad(indent)));
        }
        self.breaks.pop();
    }
}

/// `a, b` / `[a]` as a Python unpacking target.
fn unpack_target(names: &[String]) -> String {
    if names.len() == 1 {
        format!("[{}]", names[0])
    } else {
        names.join(", ")
    }
}

/// A non-computed property key's name (`a`, `'a'`), if it is a plain one.
fn property_key_name(key: &PropertyKey<'_>) -> Option<String> {
    match key {
        PropertyKey::StaticIdentifier(id) => Some(id.name.to_string()),
        PropertyKey::StringLiteral(s) => s.value.as_str().map(str::to_string),
        _ => None,
    }
    .filter(|name| {
        let mut chars = name.chars();
        chars
            .next()
            .is_some_and(|c| c.is_ascii_alphabetic() || c == '_' || c == '$')
            && chars.all(|c| c.is_ascii_alphanumeric() || c == '_')
            && !name.contains('$')
    })
}

/// A relative import specifier resolved against the importing module's path, `.js` read as the
/// `.ts` it is compiled from (`src/memory/pyyaml.ts`). None for a bare specifier.
/// J90-2: the compiled modules of the call `program` imports a value from (a type-only import
/// binds nothing at run time and is no edge of an import cycle).
/// J103-U5: each name `program` binds to a class, by key (`<module>#<Class>`): its own top-level
/// classes, and the names it imports (value or type) that a compiled module of the call exports
/// as a class or that a class adapter row declares.
pub fn class_keys(
    program: &Program<'_>,
    path: &str,
    modules: &HashMap<String, ModuleExports>,
    adapters: &AdapterTable,
) -> BTreeMap<String, String> {
    let mut out = BTreeMap::new();
    for stmt in &program.body {
        if let Statement::ImportDeclaration(i) = stmt {
            let (Some(spec), Some(specifiers)) = (i.source.value.as_str(), &i.specifiers) else {
                continue;
            };
            let Some(target) = resolve_specifier(path, spec) else {
                continue;
            };
            for specifier in specifiers {
                let ImportDeclarationSpecifier::ImportSpecifier(s) = specifier else {
                    continue;
                };
                let imported = s.imported.name().to_string();
                let is_class = match modules.get(&target) {
                    Some(m) => m.names.get(&imported).is_some_and(|(_, c)| *c),
                    None => adapters.import(&target, &imported).is_some_and(|a| {
                        matches!(
                            a.kind,
                            AdapterKind::Class(_) | AdapterKind::ImportedClass(_)
                        )
                    }),
                };
                if is_class {
                    out.insert(s.local.name.to_string(), format!("{target}#{imported}"));
                }
            }
            continue;
        }
        let decl = match stmt {
            Statement::ExportDeclaration(e) => Some(&e.declaration),
            _ => stmt.as_declaration(),
        };
        if let Some(Declaration::ClassDeclaration(c)) = decl
            && let Some(id) = &c.id
        {
            out.insert(id.name.to_string(), format!("{path}#{}", id.name));
        }
    }
    out
}

/// J103-U5: each module-level function's declared return type (`types::decl_ty`).
pub fn fn_decls(
    program: &Program<'_>,
    decls: &TypeDecls,
    classes: &BTreeMap<String, String>,
    infos: &BTreeMap<String, ClassInfo>,
) -> HashMap<String, DeclTy> {
    let mut out = HashMap::new();
    for stmt in &program.body {
        let decl = match stmt {
            Statement::ExportDeclaration(e) => Some(&e.declaration),
            _ => stmt.as_declaration(),
        };
        if let Some(Declaration::FunctionDeclaration(f)) = decl
            && let Some(id) = &f.id
            && !f.r#async
            && !f.generator
            && let Some(ret) = &f.return_type
        {
            let d = types::decl_ty(&ret.type_annotation, decls, classes, infos);
            if !d.is_empty() {
                out.insert(id.name.to_string(), d);
            }
        }
    }
    out
}

/// J103-U5 (row 4): every compiled module `program` imports or re-exports from, type-only
/// imports included (`compiled_imports` keeps the value imports only).
pub fn imported_modules(
    program: &Program<'_>,
    path: &str,
    modules: &HashMap<String, ModuleExports>,
) -> HashSet<String> {
    let mut out = HashSet::new();
    for stmt in &program.body {
        let source = match stmt {
            Statement::ImportDeclaration(i) => &i.source,
            Statement::ExportFromDeclaration(e) => &e.source,
            Statement::ExportAllDeclaration(e) => &e.source,
            _ => continue,
        };
        if let Some(spec) = source.value.as_str()
            && let Some(target) = resolve_specifier(path, spec)
            && modules.contains_key(&target)
        {
            out.insert(target);
        }
    }
    out
}

pub fn compiled_imports(
    program: &Program<'_>,
    path: &str,
    modules: &HashMap<String, ModuleExports>,
) -> HashSet<String> {
    let mut out = HashSet::new();
    for stmt in &program.body {
        // J90-3: a value re-export binds what an import of the same names would.
        if let Statement::ExportFromDeclaration(e) = stmt
            && !e.export_kind.is_type()
            && e.specifiers.iter().any(|s| !s.export_kind.is_type())
        {
            if let Some(spec) = e.source.value.as_str()
                && let Some(target) = resolve_specifier(path, spec)
                && modules.contains_key(&target)
            {
                out.insert(target);
            }
            continue;
        }
        let Statement::ImportDeclaration(i) = stmt else {
            continue;
        };
        if i.import_kind.is_type() {
            continue;
        }
        let values = i.specifiers.as_ref().is_some_and(|specifiers| {
            specifiers.iter().any(|s| match s {
                ImportDeclarationSpecifier::ImportSpecifier(s) => !s.import_kind.is_type(),
                _ => true,
            })
        });
        if !values {
            continue;
        }
        if let Some(spec) = i.source.value.as_str()
            && let Some(target) = resolve_specifier(path, spec)
            && modules.contains_key(&target)
        {
            out.insert(target);
        }
    }
    out
}

pub fn resolve_specifier(importer: &str, spec: &str) -> Option<String> {
    // J87-3: a Node builtin (`node:fs`) is its own key in the adapter table.
    if spec.starts_with("node:") {
        return Some(spec.to_string());
    }
    if !(spec.starts_with("./") || spec.starts_with("../")) {
        return None;
    }
    let mut parts: Vec<&str> = importer.split('/').collect();
    parts.pop();
    for piece in spec.split('/') {
        match piece {
            "." | "" => {}
            ".." => {
                parts.pop()?;
            }
            other => parts.push(other),
        }
    }
    let joined = parts.join("/");
    Some(match joined.strip_suffix(".js") {
        Some(stem) => format!("{stem}.ts"),
        None => joined,
    })
}

/// What one module exports (source name -> (Python name, is a class)) and the method names its
/// classes declare, read off the AST before anything is lowered, so another module can import it.
/// J89-4a: the names of a module's top-level generator functions (`function*`), exported or not.
pub fn generator_names(program: &Program<'_>) -> HashSet<String> {
    let mut out = HashSet::new();
    for stmt in &program.body {
        let decl = match stmt {
            Statement::ExportDeclaration(e) => Some(&e.declaration),
            _ => stmt.as_declaration(),
        };
        if let Some(Declaration::FunctionDeclaration(f)) = decl
            && f.generator
            && let Some(id) = &f.id
        {
            out.insert(id.name.to_string());
        }
    }
    out
}

/// J103-UM1: a top-level function declaration of a module, for the `[[async_kept]]` /
/// `[[async_boundary]]` row checks (`lib.rs`, `check_async_rows`).
pub struct TopFunction {
    pub span: Span,
    pub is_async: bool,
    /// `export function`, or named in an `export { ... }` list.
    pub exported: bool,
    /// J103-UM5: exported only through an `export { ... }` list.
    pub listed: bool,
}

/// J103-UM1: the module's top-level function declarations, by source name.
pub fn top_functions(program: &Program<'_>) -> HashMap<String, TopFunction> {
    let mut listed: HashSet<String> = HashSet::new();
    for stmt in &program.body {
        if let Statement::ExportNamedDeclaration(e) = stmt {
            for specifier in &e.specifiers {
                listed.insert(specifier.local.name().to_string());
            }
        }
    }
    let mut out = HashMap::new();
    for stmt in &program.body {
        let (decl, exported) = match stmt {
            Statement::ExportDeclaration(e) => (Some(&e.declaration), true),
            _ => (stmt.as_declaration(), false),
        };
        if let Some(Declaration::FunctionDeclaration(f)) = decl
            && f.body.is_some()
            && let Some(id) = &f.id
        {
            out.insert(
                id.name.to_string(),
                TopFunction {
                    span: f.span,
                    is_async: f.r#async,
                    exported: exported || listed.contains(id.name.as_str()),
                    listed: !exported && listed.contains(id.name.as_str()),
                },
            );
        }
    }
    out
}

/// J103-UM5: the sync `def` that keeps a kept export's public name: `def_line` is the kept body's
/// `async def` line (`<indent>async def <kept>(<params>):`), `public` the name, and the lines
/// answered follow the kept body (two blank lines first; a method's caller skips one). A method
/// (`indent` four spaces) reaches its kept body through `self`.
fn sync_wrapper(def_line: &str, kept: &str, public: &str, indent: &str) -> Vec<String> {
    let open = def_line.find('(').map_or(0, |i| i + 1);
    let close = def_line.rfind("):").unwrap_or(def_line.len());
    let params = &def_line[open..close];
    let method = !indent.is_empty();
    let bare: Vec<&str> = params
        .split(", ")
        .filter(|p| !p.is_empty())
        .map(|p| p.split('=').next().unwrap_or(p))
        .skip(usize::from(method))
        .collect();
    let target = if method {
        format!("self.{kept}")
    } else {
        kept.to_string()
    };
    vec![
        String::new(),
        String::new(),
        format!("{indent}def {public}({params}):"),
        format!(
            "{indent}    return _js_run_sync({target}({}))",
            bare.join(", ")
        ),
    ]
}

/// J103-UM4: a builtin (an array's, a string's, a Map's, ...) declares a method `name`, so a call
/// `x.name(...)` on a receiver the compiler cannot type may be the builtin's.
pub fn is_builtin_method(name: &str) -> bool {
    JS_METHOD_NAMES.contains(&name) || METHODS.iter().any(|(m, ..)| *m == name)
}

/// J103-UM4: a method of a top-level class of a module, for the method rows of `[[async_kept]]` /
/// `[[async_boundary]]` (`lib.rs`, `check_async_rows`).
pub struct TopMethod {
    pub span: Span,
    pub is_async: bool,
    /// A plain instance method (not static, not a getter, setter or constructor).
    pub instance: bool,
    /// Declared `private` (or `protected`): TypeScript lets only the class itself call it.
    pub private: bool,
    /// Its class is `export class`, or named in an `export { ... }` list.
    pub class_exported: bool,
    /// J103-UM5: its class is exported only through an `export { ... }` list.
    pub class_listed: bool,
}

/// J103-UM4: the methods of the module's top-level classes, by `Class.method`.
pub fn top_methods(program: &Program<'_>) -> HashMap<String, TopMethod> {
    let mut listed: HashSet<String> = HashSet::new();
    for stmt in &program.body {
        if let Statement::ExportNamedDeclaration(e) = stmt {
            for specifier in &e.specifiers {
                listed.insert(specifier.local.name().to_string());
            }
        }
    }
    let mut out = HashMap::new();
    for stmt in &program.body {
        let (decl, exported) = match stmt {
            Statement::ExportDeclaration(e) => (Some(&e.declaration), true),
            _ => (stmt.as_declaration(), false),
        };
        let Some(Declaration::ClassDeclaration(c)) = decl else {
            continue;
        };
        let Some(id) = &c.id else { continue };
        let class_exported = exported || listed.contains(id.name.as_str());
        for element in &c.body.body {
            let ClassElement::MethodDefinition(m) = element else {
                continue;
            };
            let Some(name) = property_key_name(&m.key) else {
                continue;
            };
            out.insert(
                format!("{}.{name}", id.name),
                TopMethod {
                    span: m.span,
                    is_async: m.value.r#async,
                    instance: !m.r#static && m.kind == MethodDefinitionKind::Method,
                    private: m
                        .accessibility
                        .is_some_and(|a| a != TSAccessibility::Public),
                    class_exported,
                    class_listed: !exported && class_exported,
                },
            );
        }
    }
    out
}

/// J103-UM4: the fields a top-level class's constructor stores a parameter annotated
/// Promise-callable into, at its top level (`this.<field> = <param>;`): (class, field, the
/// parameter's index). `lib.rs` keeps those of the classes with kept methods (*held* fields).
pub fn held_stores(
    program: &Program<'_>,
    promise_fn: &dyn Fn(&str) -> bool,
) -> Vec<(String, String, usize)> {
    let mut out = Vec::new();
    for stmt in &program.body {
        let decl = match stmt {
            Statement::ExportDeclaration(e) => Some(&e.declaration),
            _ => stmt.as_declaration(),
        };
        let Some(Declaration::ClassDeclaration(c)) = decl else {
            continue;
        };
        let Some(id) = &c.id else { continue };
        for element in &c.body.body {
            let ClassElement::MethodDefinition(m) = element else {
                continue;
            };
            if m.kind != MethodDefinitionKind::Constructor {
                continue;
            }
            let params: Vec<Option<&str>> = m
                .value
                .params
                .items
                .iter()
                .map(|p| match &p.pattern {
                    BindingPattern::BindingIdentifier(b)
                        if p.type_annotation.as_ref().is_some_and(|a| {
                            types::returns_promise(&a.type_annotation, promise_fn)
                        }) =>
                    {
                        Some(b.name.as_str())
                    }
                    _ => None,
                })
                .collect();
            let statements = m.value.body.as_ref().map_or(&[][..], |b| &b.statements);
            for s in statements {
                let Statement::ExpressionStatement(e) = s else {
                    continue;
                };
                let Expression::AssignmentExpression(a) = strip(&e.expression) else {
                    continue;
                };
                let (AssignmentTarget::StaticMemberExpression(target), Expression::Identifier(v)) =
                    (&a.left, strip(&a.right))
                else {
                    continue;
                };
                if a.operator != AssignmentOperator::Assign
                    || !matches!(strip(&target.object), Expression::ThisExpression(_))
                {
                    continue;
                }
                if let Some(at) = params.iter().position(|p| *p == Some(v.name.as_str())) {
                    out.push((id.name.to_string(), target.property.name.to_string(), at));
                }
            }
        }
    }
    out
}

/// J103-C1: the module's top-level `async function`s, by source name (`ModuleExports::asyncs`).
pub fn async_names(program: &Program<'_>) -> HashSet<String> {
    let mut out = HashSet::new();
    for stmt in &program.body {
        let decl = match stmt {
            Statement::ExportDeclaration(e) => Some(&e.declaration),
            _ => stmt.as_declaration(),
        };
        if let Some(Declaration::FunctionDeclaration(f)) = decl
            && f.r#async
            && let Some(id) = &f.id
        {
            out.insert(id.name.to_string());
        }
    }
    out
}

/// J103-C1: member names whose call is an async call, declared by the module's top-level classes
/// (an async method; a field or parameter property typed as a function answering a `Promise`),
/// interfaces and type-literal aliases (a method signature answering a `Promise`; a property
/// signature of such a function type). `promise_fn` names the aliases of such function types.
/// J103-CX: and every object type written at any depth in a module-level declaration's types (an
/// alias, an interface, a class member's, a function's or arrow's parameters and return, a
/// variable's annotation): `types::promise_members`.
pub fn async_members(program: &Program<'_>, promise_fn: &dyn Fn(&str) -> bool) -> HashSet<String> {
    let mut out = BTreeSet::new();
    let walk = |a: Option<&TSTypeAnnotation<'_>>, out: &mut BTreeSet<String>| {
        if let Some(a) = a {
            types::promise_members(&a.type_annotation, promise_fn, out);
        }
    };
    let promise_typed = |a: Option<&TSTypeAnnotation<'_>>| {
        a.is_some_and(|a| types::returns_promise(&a.type_annotation, promise_fn))
    };
    for stmt in &program.body {
        let decl = match stmt {
            Statement::ExportDeclaration(e) => Some(&e.declaration),
            _ => stmt.as_declaration(),
        };
        match decl {
            Some(Declaration::ClassDeclaration(c)) => {
                for element in &c.body.body {
                    match element {
                        ClassElement::MethodDefinition(m) => {
                            if m.value.r#async {
                                out.extend(property_key_name(&m.key));
                            }
                            for p in &m.value.params.items {
                                if m.kind == MethodDefinitionKind::Constructor
                                    && (p.accessibility.is_some() || p.readonly)
                                    && let BindingPattern::BindingIdentifier(id) = &p.pattern
                                    && promise_typed(p.type_annotation.as_deref())
                                {
                                    out.insert(id.name.to_string());
                                }
                                walk(p.type_annotation.as_deref(), &mut out);
                            }
                            walk(m.value.return_type.as_deref(), &mut out);
                        }
                        ClassElement::PropertyDefinition(p) => {
                            if promise_typed(p.type_annotation.as_deref()) {
                                out.extend(property_key_name(&p.key));
                            }
                            walk(p.type_annotation.as_deref(), &mut out);
                        }
                        _ => {}
                    }
                }
            }
            Some(Declaration::TSInterfaceDeclaration(i)) => {
                types::promise_signatures(&i.body.body, promise_fn, &mut out);
            }
            Some(Declaration::TSTypeAliasDeclaration(a)) => {
                types::promise_members(&a.type_annotation, promise_fn, &mut out);
            }
            Some(Declaration::FunctionDeclaration(f)) => {
                types::promise_params(&f.params, promise_fn, &mut out);
                walk(f.return_type.as_deref(), &mut out);
            }
            Some(Declaration::VariableDeclaration(v)) => {
                for d in &v.declarations {
                    walk(d.type_annotation.as_deref(), &mut out);
                    if let Some(Expression::ArrowFunctionExpression(a)) = &d.init {
                        types::promise_params(&a.params, promise_fn, &mut out);
                        walk(a.return_type.as_deref(), &mut out);
                    }
                }
            }
            _ => {}
        }
    }
    out.into_iter().collect()
}

/// J103-CX (review F2): whether the module's export `name` answers a `Promise` (an `async`
/// function or arrow; a declared `Promise` return; a `const` annotated with a function type
/// answering one), and where it is named. `None` when the export is not found or its answer
/// cannot be read from the module alone (an initializer that is not a function).
pub fn export_answers_promise(
    program: &Program<'_>,
    name: &str,
    promise_fn: &dyn Fn(&str) -> bool,
) -> Option<(bool, Span)> {
    let returns = |r: &Option<oxc_allocator::Box<'_, TSTypeAnnotation<'_>>>| {
        r.as_ref()
            .is_some_and(|r| types::is_promise(&r.type_annotation))
    };
    for stmt in &program.body {
        let Statement::ExportDeclaration(e) = stmt else {
            continue;
        };
        match &e.declaration {
            Declaration::FunctionDeclaration(f) => {
                if let Some(id) = &f.id
                    && id.name == name
                {
                    return Some((f.r#async || returns(&f.return_type), id.span));
                }
            }
            Declaration::VariableDeclaration(v) => {
                for d in &v.declarations {
                    let BindingPattern::BindingIdentifier(id) = &d.id else {
                        continue;
                    };
                    if id.name != name {
                        continue;
                    }
                    if let Some(a) = &d.type_annotation {
                        return match &a.type_annotation {
                            t if types::returns_promise(t, promise_fn) => Some((true, id.span)),
                            TSType::TSFunctionType(_) => Some((false, id.span)),
                            _ => None,
                        };
                    }
                    return match &d.init {
                        Some(Expression::ArrowFunctionExpression(f)) => {
                            Some((f.r#async || returns(&f.return_type), id.span))
                        }
                        Some(Expression::FunctionExpression(f)) => {
                            Some((f.r#async || returns(&f.return_type), id.span))
                        }
                        _ => None,
                    };
                }
            }
            _ => {}
        }
    }
    None
}

/// J103-CX (review F6): the names of the module's top-level classes' sync methods.
pub fn sync_methods(program: &Program<'_>) -> Vec<String> {
    let mut out = Vec::new();
    for stmt in &program.body {
        let decl = match stmt {
            Statement::ExportDeclaration(e) => Some(&e.declaration),
            _ => stmt.as_declaration(),
        };
        if let Some(Declaration::ClassDeclaration(c)) = decl {
            for element in &c.body.body {
                if let ClassElement::MethodDefinition(m) = element
                    && m.kind == MethodDefinitionKind::Method
                    && !m.value.r#async
                {
                    out.extend(property_key_name(&m.key));
                }
            }
        }
    }
    out
}

/// J103-CX: per module-level function and class (its constructor), which parameters are annotated
/// Promise-callable (`types::returns_promise`): `ModuleCtx::promise_params`.
pub fn promise_params(
    program: &Program<'_>,
    promise_fn: &dyn Fn(&str) -> bool,
) -> Vec<(String, Vec<bool>)> {
    let flags = |params: &FormalParameters<'_>| -> Vec<bool> {
        let typed = |p: &FormalParameter<'_>| {
            p.type_annotation
                .as_ref()
                .is_some_and(|a| types::returns_promise(&a.type_annotation, promise_fn))
        };
        params.items.iter().map(typed).collect()
    };
    let mut out = Vec::new();
    for stmt in &program.body {
        let decl = match stmt {
            Statement::ExportDeclaration(e) => Some(&e.declaration),
            _ => stmt.as_declaration(),
        };
        match decl {
            Some(Declaration::FunctionDeclaration(f)) => {
                if let Some(id) = &f.id {
                    out.push((id.name.to_string(), flags(&f.params)));
                }
            }
            Some(Declaration::ClassDeclaration(c)) => {
                let ctor = c.body.body.iter().find_map(|e| match e {
                    ClassElement::MethodDefinition(m)
                        if m.kind == MethodDefinitionKind::Constructor =>
                    {
                        Some(flags(&m.value.params))
                    }
                    _ => None,
                });
                if let (Some(id), Some(ctor)) = (&c.id, ctor) {
                    out.push((id.name.to_string(), ctor));
                }
            }
            _ => {}
        }
    }
    out
}

/// What a module offers the others of its call: its exports, the method names its EXPORTED
/// classes declare (they reach every module of the call), and the method names its other classes
/// declare (J89-5a: they dispatch in this module only, as an `ImportedClass` adapter's do).
pub type ModuleScan = (
    HashMap<String, (String, bool)>,
    HashSet<String>,
    HashSet<String>,
);

pub fn scan_module(program: &Program<'_>) -> ModuleScan {
    let mut exports = HashMap::new();
    let mut class_methods: Vec<(String, Vec<String>)> = Vec::new();
    let mut locals: HashMap<String, (String, bool)> = HashMap::new();
    for stmt in &program.body {
        let (decl, exported) = match stmt {
            Statement::ExportDeclaration(e) => (Some(&e.declaration), true),
            _ => (stmt.as_declaration(), false),
        };
        let Some(decl) = decl else { continue };
        let mut bind = |name: &str, entry: (String, bool)| {
            locals.insert(name.to_string(), entry.clone());
            if exported {
                exports.insert(name.to_string(), entry);
            }
        };
        match decl {
            Declaration::FunctionDeclaration(f) => {
                if let Some(id) = &f.id {
                    bind(
                        id.name.as_str(),
                        (py_name(id.name.as_str(), true, !exported), false),
                    );
                }
            }
            Declaration::VariableDeclaration(v) => {
                // J89-2: a module-level `let` is a live binding another compiled module would
                // import as a snapshot (`from .m import X` copies the value once), so it is not
                // offered to them: such an import is refused as one the module does not export.
                if v.kind != VariableDeclarationKind::Const {
                    continue;
                }
                for d in &v.declarations {
                    if let BindingPattern::BindingIdentifier(id) = &d.id {
                        bind(
                            id.name.as_str(),
                            (py_name(id.name.as_str(), true, !exported), false),
                        );
                    }
                }
            }
            Declaration::ClassDeclaration(c) => {
                if let Some(id) = &c.id {
                    bind(
                        id.name.as_str(),
                        (class_py_name(id.name.as_str(), exported), true),
                    );
                }
                let mut declared = Vec::new();
                for element in &c.body.body {
                    if let ClassElement::MethodDefinition(m) = element
                        && m.kind == MethodDefinitionKind::Method
                        && let Some(name) = property_key_name(&m.key)
                    {
                        declared.push(name);
                    }
                }
                // An anonymous class cannot be named by an export (and is refused when lowered).
                let name =
                    c.id.as_ref()
                        .map_or(String::new(), |id| id.name.to_string());
                class_methods.push((name, declared));
            }
            _ => {}
        }
    }
    for stmt in &program.body {
        if let Statement::ExportNamedDeclaration(e) = stmt {
            for specifier in &e.specifiers {
                let name = specifier.local.name().to_string();
                if let Some(entry) = locals.get(&name) {
                    exports.insert(name, entry.clone());
                }
            }
        }
    }
    // J89-5a: a class no export names is reachable from another module only as a value a function
    // returned. There a call of one of its methods that a builtin shares (`row.get(t)`) is the
    // builtin's helper, which refuses an instance at run time (`_js_outside`), and a read of one as
    // a value is refused by `_js_object_get`: never a different answer. So its method names stay
    // in its own module, and the other modules' builtin calls are not dispatched for it.
    let mut methods = HashSet::new();
    let mut private = HashSet::new();
    for (name, declared) in class_methods {
        let exported = exports.get(&name).is_some_and(|(_, is_class)| *is_class);
        if exported {
            methods.extend(declared);
        } else {
            private.extend(declared);
        }
    }
    (exports, methods, private)
}

// -------------------------------------------------------------------- helpers

/// J87: the Python name of a hoisted UTF-16 view (`_jsu_` is neither a runtime name, which all
/// start `_js_`, `_Js` or `_JS_`, nor a source one, which may not start `_js`).
fn units_name(name: &str) -> String {
    format!("_jsu_{}", py_name(name, false, false))
}

/// J90-2: `name` appears in `code` as a whole Python identifier (as `lib.rs`'s `uses`).
fn uses_ident(code: &str, name: &str) -> bool {
    let ident = |c: char| c.is_ascii_alphanumeric() || c == '_';
    code.match_indices(name).any(|(at, _)| {
        let before = code[..at].chars().next_back();
        let after = code[at + name.len()..].chars().next();
        !before.is_some_and(ident) && !after.is_some_and(ident)
    })
}

fn method_as_value(name: &str) -> String {
    format!("method .{name} read as a value (a method may only be called directly)")
}

/// J90-P3: the lines with every compiler temporary (`_js_caught`, `_js_error`, `_js_fn`,
/// `_js_arg`, `_js_t`, `_js_first`, `_js_obj`, `_js_switch`, `_js_item` followed by digits, as a
/// whole name) renumbered in the order it first appears: two bodies that differ only in which
/// numbers their temporaries got are equal here.
fn canonical_temps(lines: &[&String]) -> Vec<String> {
    const TEMPS: [&str; 9] = [
        "caught", "error", "fn", "arg", "t", "first", "obj", "switch", "item",
    ];
    let word = |c: u8| c.is_ascii_alphanumeric() || c == b'_';
    let mut seen: HashMap<String, usize> = HashMap::new();
    let mut out = Vec::with_capacity(lines.len());
    for line in lines {
        let bytes = line.as_bytes();
        let mut text = String::with_capacity(line.len());
        let mut at = 0;
        while at < bytes.len() {
            let start_ok = at == 0 || !word(bytes[at - 1]);
            let mut taken = None;
            if start_ok && line[at..].starts_with("_js_") {
                for temp in TEMPS {
                    let rest = &line[at + 4..];
                    if let Some(digits) = rest.strip_prefix(temp) {
                        let n = digits.bytes().take_while(u8::is_ascii_digit).count();
                        let end = at + 4 + temp.len() + n;
                        if n > 0 && (end == bytes.len() || !word(bytes[end])) {
                            taken = Some(end);
                            break;
                        }
                    }
                }
            }
            match taken {
                Some(end) => {
                    let name = &line[at..end];
                    let next = seen.len();
                    let k = *seen.entry(name.to_string()).or_insert(next);
                    text.push_str(&format!("\u{0}{k}"));
                    at = end;
                }
                None => {
                    let ch = line[at..].chars().next().unwrap();
                    text.push(ch);
                    at += ch.len_utf8();
                }
            }
        }
        out.push(text);
    }
    out
}

fn pad(indent: usize) -> String {
    "    ".repeat(indent)
}

fn join_params(names: &[(String, String)]) -> String {
    names
        .iter()
        .map(|(_, py)| py.as_str())
        .collect::<Vec<_>>()
        .join(", ")
}

/// `value` as a JS double holds it (SUBSET.md, Numbers): wrapped in `_js_num` unless it already is.
fn js_num(value: Py) -> Py {
    if value.is_double || value.is_str {
        value
    } else {
        Py {
            is_num: value.is_num,
            is_double: true,
            pure: value.pure,
            ..Py::atom(format!("_js_num({})", value.code))
        }
    }
}

/// `left <op> right` for `+ - * / %`, from lowered operands (shared by `a op b` and `a op= b`).
/// J87: the result of an optimistic operand is optimistic (`types::Fact::top`).
fn arith(op: BinaryOperator, left: Py, right: Py) -> Py {
    let optimistic = left.top || right.top;
    let result = arith_of(op, left, right);
    if optimistic {
        result.with_fact(None)
    } else {
        result
    }
}

fn arith_of(op: BinaryOperator, left: Py, right: Py) -> Py {
    use BinaryOperator as Op;
    if let Some(fast) = f64_arith(op, &left, &right) {
        return fast;
    }
    // J91-1 (#341): two indices (each an int in `[0, 2**52]`) add to an int within 2**53 and
    // subtract to one within 2**52 of zero: the exact result is a double's exact int, so it is
    // JS's, and Python's int arithmetic is the whole lowering (no `_js_num`). Not for an
    // optimistic operand (`arith` re-marks the result optimistic, as for any other).
    if left.is_idx && right.is_idx && !left.top && !right.top {
        let (sym, prec) = match op {
            Op::Addition => ("+", ADD),
            Op::Subtraction => ("-", ADD),
            _ => ("", 0),
        };
        if !sym.is_empty() {
            return Py {
                is_num: true,
                is_double: true,
                is_int: true,
                pure: left.pure && right.pure,
                ..Py::new(
                    format!("{} {sym} {}", left.at(prec), right.at(prec + 1)),
                    prec,
                )
            };
        }
    }
    match op {
        Op::Subtraction => {
            let (left, right) = (js_num(left), js_num(right));
            rounded(format!("{} - {}", left.at(ADD), right.at(ADD + 1)))
        }
        // J103-U2: two BigInts (each `isinstance` of `_JsBigInt`): `_js_add` answers a fresh
        // `_JsBigInt` itself (its J103-D7 branch for two exact ones, `_js_bigint_operands` for a
        // subclass), so the sum is `big`. Two exact ones (`big`): that branch inline,
        // `_JsBigInt(a.value + b.value)`, the operand of `_JsBigInt(<name or integer>)` read as
        // itself (what `.value` of it is).
        Op::Addition if left.is_bigint && right.is_bigint && !left.top && !right.top => {
            let code = if left.is_big && right.is_big {
                format!("_JsBigInt({} + {})", big_value(&left), big_value(&right))
            } else {
                format!("_js_add({}, {})", left.code, right.code)
            };
            Py {
                is_big: true,
                is_bigint: true,
                pure: false,
                ..Py::atom(code)
            }
        }
        Op::Addition => {
            if left.is_num && right.is_num {
                let (left, right) = (js_num(left), js_num(right));
                rounded(format!("{} + {}", left.at(ADD), right.at(ADD + 1)))
            } else if left.is_str && right.is_str {
                // J86: a lead surrogate ending `left` and a trail surrogate starting `right` form
                // one character in JS; `_js_cat` joins them unless either end is known safe.
                let code = if left.safe_end || right.safe_start {
                    format!("{} + {}", left.at(ADD), right.at(ADD + 1))
                } else {
                    format!("_js_cat({}, {})", left.code, right.code)
                };
                let prec = if code.starts_with("_js_cat(") {
                    ATOM
                } else {
                    ADD
                };
                Py {
                    is_str: true,
                    safe_start: left.safe_start,
                    safe_end: right.safe_end,
                    ..Py::new(code, prec)
                }
            } else {
                Py::atom(format!("_js_add({}, {})", left.code, right.code))
            }
        }
        other => {
            // J86: `*`, `/`, `%` through the runtime: doubles (with -0, Infinity and NaN where JS
            // has them) or two BigInts exactly; a mix is the TypeError JS raises.
            let helper = match other {
                Op::Multiplication => "_js_mul",
                Op::Division => "_js_div",
                _ => "_js_mod",
            };
            Py {
                is_num: left.is_num && right.is_num,
                is_double: true,
                ..Py::atom(format!("{helper}({}, {})", left.code, right.code))
            }
        }
    }
}

/// J103-U2: the int a `big` value holds, as an operand of `+`: the `x` of `_JsBigInt(x)` when `x`
/// is a name or an integer literal (the value `.value` would read), else `<value>.value`.
fn big_value(p: &Py) -> String {
    if let Some(inner) = p
        .code
        .strip_prefix("_JsBigInt(")
        .and_then(|rest| rest.strip_suffix(')'))
    {
        let digits = inner.strip_prefix('-').unwrap_or(inner);
        let name = !inner.is_empty()
            && inner.chars().all(|c| c.is_ascii_alphanumeric() || c == '_')
            && !inner.starts_with(|c: char| c.is_ascii_digit())
            && !crate::pyfmt::is_py_keyword(inner);
        let int = !digits.is_empty() && digits.chars().all(|c| c.is_ascii_digit());
        if name || int && !inner.starts_with('-') {
            return inner.to_string();
        }
        // J103-U3: `_JsBigInt(int(y))`, `y` a name: its `.value` is that `int(y)`.
        if let Some(arg) = inner.strip_prefix("int(").and_then(|r| r.strip_suffix(')'))
            && is_name(arg)
        {
            return inner.to_string();
        }
    }
    format!("{}.value", p.at(ATOM))
}

/// J89-3: `left <op> right` for `+ - * /` when both are proven numbers and at least one is a
/// proven float. Python's float arithmetic is IEEE-754's, and an int within 2**53 (all a proven
/// number can be) converts to the double it is exactly, so `+`, `-` and `*` are the native
/// operators and the result is a float. Division is native too, except that a zero divisor
/// (`0.0`, `-0.0`, or an int 0), where Python raises ZeroDivisionError, takes `_js_div`'s answer (a
/// signed Infinity or NaN, a float either way): inline when the divisor is a name or a literal (read
/// twice; both operands are side-effect free there), else through `_js_fdiv`. `%` keeps its helper.
/// Where the general helpers spell an integral product or quotient as an int, this spells it as a
/// float: the same JS value, which every runtime helper reads either way (`+` of two floats was
/// already one, J89-2).
fn f64_arith(op: BinaryOperator, left: &Py, right: &Py) -> Option<Py> {
    use BinaryOperator as Op;
    let num = |p: &Py| p.is_num && p.is_double && !p.top;
    if !(num(left) && num(right) && (left.is_f64 || right.is_f64)) {
        return None;
    }
    let simple = |p: &Py| {
        let c = p.code.as_str();
        p.pure
            && !c.is_empty()
            && (c.chars().all(|ch| ch.is_ascii_alphanumeric() || ch == '_')
                && !c.starts_with(|ch: char| ch.is_ascii_digit())
                || c.parse::<f64>().is_ok())
    };
    let (code, prec) = match op {
        Op::Addition => (format!("{} + {}", left.at(ADD), right.at(ADD + 1)), ADD),
        Op::Subtraction => (format!("{} - {}", left.at(ADD), right.at(ADD + 1)), ADD),
        Op::Multiplication => (format!("{} * {}", left.at(MUL), right.at(MUL + 1)), MUL),
        Op::Division => match right.code.parse::<f64>() {
            Ok(divisor) if divisor != 0.0 => {
                (format!("{} / {}", left.at(MUL), right.at(MUL + 1)), MUL)
            }
            _ if simple(right) && left.pure => (
                format!(
                    "{l} / {r} if {r} else _js_div({lc}, {r})",
                    l = left.at(MUL),
                    r = right.code,
                    lc = left.code
                ),
                TERNARY,
            ),
            _ => (format!("_js_fdiv({}, {})", left.code, right.code), ATOM),
        },
        _ => return None,
    };
    Some(Py {
        is_num: true,
        is_double: true,
        is_f64: true,
        pure: left.pure && right.pure,
        ..Py::new(code, prec)
    })
}

fn is_lead(unit: u16) -> bool {
    (0xd800..=0xdbff).contains(&unit)
}

fn is_trail(unit: u16) -> bool {
    (0xdc00..=0xdfff).contains(&unit)
}

/// The statement list cannot run off its end: its last statement returns or throws (through
/// blocks, and an `if` whose both arms exit).
/// J103-U3: the name `x` of the first `typeof x` compared with the string `'object'` in `test`
/// (through `!`, `&&`, `||` and parentheses), if any.
fn typeof_object_name(test: &Expression<'_>) -> Option<String> {
    match strip_parens(test) {
        Expression::LogicalExpression(l) => {
            typeof_object_name(&l.left).or_else(|| typeof_object_name(&l.right))
        }
        Expression::UnaryExpression(u) if u.operator == UnaryOperator::LogicalNot => {
            typeof_object_name(&u.argument)
        }
        Expression::BinaryExpression(b)
            if matches!(
                b.operator,
                BinaryOperator::StrictEquality | BinaryOperator::StrictInequality
            ) =>
        {
            for (side, other) in [(&b.left, &b.right), (&b.right, &b.left)] {
                if let (Expression::UnaryExpression(u), Expression::StringLiteral(lit)) =
                    (strip_parens(side), strip_parens(other))
                    && u.operator == UnaryOperator::Typeof
                    && lit.value.as_str() == Some("object")
                    && let Expression::Identifier(id) = strip_parens(&u.argument)
                {
                    return Some(id.name.to_string());
                }
            }
            None
        }
        _ => None,
    }
}

/// J103-U3: the `typeof x` operand `typeof_object_name` found (the identifier expression).
fn find_typeof_arg<'b, 'a>(test: &'b Expression<'a>) -> Option<&'b Expression<'a>> {
    match strip_parens(test) {
        Expression::LogicalExpression(l) => {
            find_typeof_arg(&l.left).or_else(|| find_typeof_arg(&l.right))
        }
        Expression::UnaryExpression(u) if u.operator == UnaryOperator::LogicalNot => {
            find_typeof_arg(&u.argument)
        }
        Expression::BinaryExpression(b)
            if matches!(
                b.operator,
                BinaryOperator::StrictEquality | BinaryOperator::StrictInequality
            ) =>
        {
            for (side, other) in [(&b.left, &b.right), (&b.right, &b.left)] {
                if let (Expression::UnaryExpression(u), Expression::StringLiteral(lit)) =
                    (strip_parens(side), strip_parens(other))
                    && u.operator == UnaryOperator::Typeof
                    && lit.value.as_str() == Some("object")
                    && matches!(strip_parens(&u.argument), Expression::Identifier(_))
                {
                    return Some(&u.argument);
                }
            }
            None
        }
        _ => None,
    }
}

/// J103-U3: the value `test` has when `x` (the source name) is a Python `dict`, if every part of
/// it is decided then: `typeof x` against a string (`_js_typeof` of a `dict` is `object`), `x`
/// against `null` / `undefined` (`===`, `!==`, `==`, `!=`: a `dict` is neither), `Array.isArray(x)`
/// (false), and `!`, `&&`, `||` of decided parts. Anything else (another name, a call, a member)
/// is undecided, and so is the whole test.
fn dict_decides(test: &Expression<'_>, x: &str) -> Option<bool> {
    let is_x =
        |e: &Expression<'_>| matches!(strip_parens(e), Expression::Identifier(id) if id.name == x);
    match strip_parens(test) {
        Expression::LogicalExpression(l) => {
            let (a, b) = (dict_decides(&l.left, x)?, dict_decides(&l.right, x)?);
            match l.operator {
                LogicalOperator::And => Some(a && b),
                LogicalOperator::Or => Some(a || b),
                _ => None,
            }
        }
        Expression::UnaryExpression(u) if u.operator == UnaryOperator::LogicalNot => {
            dict_decides(&u.argument, x).map(|v| !v)
        }
        Expression::BinaryExpression(b) => {
            let (equal, strict) = match b.operator {
                BinaryOperator::StrictEquality => (true, true),
                BinaryOperator::StrictInequality => (false, true),
                BinaryOperator::Equality => (true, false),
                BinaryOperator::Inequality => (false, false),
                _ => return None,
            };
            for (side, other) in [(&b.left, &b.right), (&b.right, &b.left)] {
                if strict
                    && let (Expression::UnaryExpression(u), Expression::StringLiteral(lit)) =
                        (strip_parens(side), strip_parens(other))
                    && u.operator == UnaryOperator::Typeof
                    && is_x(&u.argument)
                {
                    let object = lit.value.as_str()? == "object";
                    return Some(object == equal);
                }
                if is_x(side)
                    && matches!(strip_parens(other), Expression::NullLiteral(_))
                        | matches!(strip_parens(other), Expression::Identifier(id) if id.name == "undefined")
                {
                    // A `dict` is neither `null` nor `undefined`: equal is false.
                    return Some(!equal);
                }
            }
            None
        }
        Expression::CallExpression(c)
            if !c.optional
                && c.arguments.len() == 1
                && matches!(strip_parens(&c.callee), Expression::StaticMemberExpression(m)
                    if !m.optional && m.property.name == "isArray"
                        && matches!(strip_parens(&m.object), Expression::Identifier(o) if o.name == "Array"))
                && c.arguments[0].as_expression().is_some_and(is_x) =>
        {
            Some(false)
        }
        _ => None,
    }
}

/// J103-U2: the largest region (statements, nested ones counted) `split_number` copies; a larger
/// one keeps the general lowering alone (the code-size guard).
const SPLIT_MAX_STATEMENTS: usize = 40;

/// J103-U2: a region `Lowerer::split_number` copies.
enum Region<'s, 'a> {
    Body(&'s Statement<'a>),
    Rest(&'s [Statement<'a>]),
}

/// J103-U2: how many statements `s` is, nested ones counted (a function body inside an expression
/// is not walked).
fn stmt_size(s: &Statement<'_>) -> usize {
    1 + match s {
        Statement::BlockStatement(b) => stmts_size(&b.body),
        Statement::IfStatement(i) => {
            stmt_size(&i.consequent) + i.alternate.as_ref().map_or(0, stmt_size)
        }
        Statement::ForStatement(f) => stmt_size(&f.body),
        Statement::ForOfStatement(f) => stmt_size(&f.body),
        Statement::ForInStatement(f) => stmt_size(&f.body),
        Statement::WhileStatement(w) => stmt_size(&w.body),
        Statement::DoWhileStatement(w) => stmt_size(&w.body),
        Statement::LabeledStatement(l) => stmt_size(&l.body),
        Statement::TryStatement(t) => {
            stmts_size(&t.block.body)
                + t.handler.as_ref().map_or(0, |h| stmts_size(&h.body.body))
                + t.finalizer.as_ref().map_or(0, |f| stmts_size(&f.body))
        }
        Statement::SwitchStatement(sw) => sw.cases.iter().map(|c| stmts_size(&c.consequent)).sum(),
        _ => 0,
    }
}

fn stmts_size(stmts: &[Statement<'_>]) -> usize {
    stmts.iter().map(stmt_size).sum()
}

/// J103-U2: `s` never falls through: it exits (`exits`), or ends in an unlabelled `continue` or
/// `break` (the caller is not directly in a `switch` case).
fn leaves(s: &Statement<'_>) -> bool {
    match s {
        Statement::ContinueStatement(c) => c.label.is_none(),
        Statement::BreakStatement(b) => b.label.is_none(),
        Statement::BlockStatement(b) => b.body.last().is_some_and(leaves),
        other => exits(other),
    }
}

/// J103-U4: whether `code` holds `name` as a whole Python identifier.
fn mentions(code: &str, name: &str) -> bool {
    let word = |c: char| c.is_alphanumeric() || c == '_';
    code.match_indices(name).any(|(at, _)| {
        !code[..at].chars().next_back().is_some_and(word)
            && !code[at + name.len()..].chars().next().is_some_and(word)
    })
}

/// J103-U4: the `this` a member chain (`this.a.b`, `this.m()`, `this[k]`) starts from.
fn this_root(e: &Expression<'_>) -> Option<Span> {
    match strip(e) {
        Expression::ThisExpression(t) => Some(t.span),
        Expression::StaticMemberExpression(m) => this_root(&m.object),
        Expression::ComputedMemberExpression(m) => this_root(&m.object),
        Expression::CallExpression(c) => this_root(&c.callee),
        _ => None,
    }
}

/// J103-U4: whether `s` is a `super(...)` call statement (an Error subclass's constructor opens
/// with one).
fn opens_with_super(s: &Statement<'_>) -> bool {
    matches!(s, Statement::ExpressionStatement(e)
        if matches!(strip(&e.expression), Expression::CallExpression(c)
            if matches!(c.callee, Expression::Super(_))))
}

/// J103-U4: whether `opening` (a constructor's `super(...)` statement) passes the constructor's
/// parameters on unchanged: plain names, no default, no rest, in order, all of them.
fn super_forwards(opening: &[Statement<'_>], params: &FormalParameters<'_>) -> bool {
    let Some(Statement::ExpressionStatement(e)) = opening.first() else {
        return false;
    };
    let Expression::CallExpression(c) = strip(&e.expression) else {
        return false;
    };
    if params.rest.is_some() || params.items.len() != c.arguments.len() {
        return false;
    }
    params.items.iter().zip(&c.arguments).all(|(p, a)| {
        let BindingPattern::BindingIdentifier(name) = &p.pattern else {
            return false;
        };
        p.initializer.is_none()
            && matches!(a.as_expression().map(strip), Some(Expression::Identifier(id)) if id.name == name.name)
    })
}

fn ends_in_exit(stmts: &[Statement<'_>]) -> bool {
    stmts.last().is_some_and(exits)
}

fn exits(s: &Statement<'_>) -> bool {
    match s {
        Statement::ReturnStatement(_) | Statement::ThrowStatement(_) => true,
        Statement::BlockStatement(b) => ends_in_exit(&b.body),
        // J87-3: both the block and the handler exit (a `finally` is refused).
        Statement::TryStatement(t) => {
            t.finalizer.is_none()
                && ends_in_exit(&t.block.body)
                && t.handler
                    .as_ref()
                    .is_some_and(|h| ends_in_exit(&h.body.body))
        }
        Statement::IfStatement(i) => {
            exits(&i.consequent) && i.alternate.as_ref().is_some_and(exits)
        }
        _ => false,
    }
}

/// J87-3: a `continue` in `s` that continues the loop `s` is the body of (not one inside a nested
/// loop, whose own `continue` it is).
fn continues_out(s: &Statement<'_>) -> bool {
    match s {
        Statement::ContinueStatement(_) => true,
        Statement::BlockStatement(b) => b.body.iter().any(continues_out),
        Statement::IfStatement(i) => {
            continues_out(&i.consequent) || i.alternate.as_ref().is_some_and(continues_out)
        }
        Statement::LabeledStatement(l) => continues_out(&l.body),
        Statement::SwitchStatement(sw) => sw
            .cases
            .iter()
            .any(|case| case.consequent.iter().any(continues_out)),
        Statement::TryStatement(t) => {
            t.block.body.iter().any(continues_out)
                || t.handler
                    .as_ref()
                    .is_some_and(|h| h.body.body.iter().any(continues_out))
                || t.finalizer
                    .as_ref()
                    .is_some_and(|f| f.body.iter().any(continues_out))
        }
        _ => false,
    }
}

/// A class's Python name: as written when exported, `_` + name otherwise (J86).
pub fn class_py_name(name: &str, exported: bool) -> String {
    if exported {
        name.to_string()
    } else {
        format!("_{name}")
    }
}

/// The result of `+` or `-` on two doubles, rounded to a double as JS does.
/// J91-1 (#341): a length (of a proven list, `len`; of a proven `str`, its UTF-16 units) is an index
/// (`types::IDX_MAX`, 2**52). A list of n items holds n pointers (8n bytes) and a `str` of n code
/// points at least n bytes, so a list past 2**52 items would need 32 PiB and a `str` past 2**51
/// code points (2**52 units) 2 PiB, in one object: the largest single-image machines address under
/// 2**47 bytes of memory (and no CPython build runs where a process can hold 2**51 bytes).
fn len_idx(value: Py) -> Py {
    Py {
        is_int: true,
        is_idx: true,
        ..value
    }
}

/// J103-U6 (B5): the Python name a value import binds, and its `from ... import` entry: `py` itself
/// when not renamed (`import { a }`), else `local` in Python spelling (a class keeps its own, as a
/// class declaration does), imported `py as <that>`.
fn renamed_py(imported: &str, local: &str, py: String, class: bool) -> (String, String) {
    if imported == local {
        return (py.clone(), py);
    }
    let alias = if class && !is_py_keyword(local) {
        class_py_name(local, true)
    } else {
        py_name(local, true, false)
    };
    if alias == py {
        return (py.clone(), py);
    }
    let entry = format!("{py} as {alias}");
    (alias, entry)
}

/// J103-U6 (B4): a whole numeric literal in Int32 range, which ToInt32 leaves as it is.
fn int32_literal(value: f64) -> Option<i64> {
    (value.fract() == 0.0 && (-2_147_483_648.0..2_147_483_648.0).contains(&value))
        .then_some(value as i64)
}

/// J103-UX2 (row d): a `[[python_args]]` constructor body after `super(...)` that only writes
/// `this.k = new.target.name` or `this.k = '<string>'`: each (key, Python value), `new.target.name`
/// being the compiled class's own JS name (`_js_n`, read from `_JS_PY_ARGS_NAMES`; the fast path
/// runs only for a compiled class). `None` for any other body.
fn python_args_fast_writes(body: &[Statement<'_>]) -> Option<Vec<(String, String)>> {
    let mut writes = Vec::new();
    for stmt in body {
        let Statement::ExpressionStatement(e) = stmt else {
            return None;
        };
        let Expression::AssignmentExpression(a) = strip(&e.expression) else {
            return None;
        };
        if a.operator != AssignmentOperator::Assign {
            return None;
        }
        let AssignmentTarget::StaticMemberExpression(target) = &a.left else {
            return None;
        };
        if !matches!(strip(&target.object), Expression::ThisExpression(_)) {
            return None;
        }
        let key = target.property.name.to_string();
        if key == "message" || writes.iter().any(|(k, _)| *k == key) {
            return None;
        }
        let value = match strip(&a.right) {
            Expression::StaticMemberExpression(m)
                if matches!(strip(&m.object), Expression::NewTarget(_))
                    && m.property.name == "name" =>
            {
                "_js_n".to_string()
            }
            Expression::StringLiteral(l) => py_str(l.value.as_str()?),
            _ => return None,
        };
        writes.push((key, value));
    }
    Some(writes)
}

/// J103-U6 (B4): a bitwise operator with an operand proven a BigInt (`types::Fact::bigint`): the
/// BigInt helper, which answers a fresh `_JsBigInt` (two BigInts) or throws JS's TypeError (a BigInt
/// and anything else; `>>>` always). An operand from a round that has not proven it yet
/// (`top`) leaves the answer optimistic. None when neither operand is a proven BigInt.
fn big_bitwise(helper: &str, left: &Py, right: &Py) -> Option<Py> {
    let code = format!("{helper}({}, {})", left.code, right.code);
    if left.top || right.top {
        return Some(Py::atom(code).with_fact(None));
    }
    (left.is_bigint || right.is_bigint).then(|| Py {
        is_big: true,
        is_bigint: true,
        ..Py::atom(code)
    })
}

fn rounded(code: String) -> Py {
    Py {
        is_num: true,
        is_double: true,
        ..Py::atom(format!("_js_num({code})"))
    }
}

fn truthy(value: Py) -> Py {
    if value.is_bool {
        value
    } else if value.is_str {
        // J87: a proven `str` is falsy exactly when empty, in both languages.
        Py::boolean(format!("{} != \"\"", value.at(CMP + 1)), CMP)
    } else if value.is_num && value.pure && !value.top && value.prec == ATOM {
        // J90-P3: a proven number named once (a name, an element read): falsy exactly when it is
        // `0`, `-0` or NaN (`x == x` is false only for NaN).
        Py::boolean(format!("{c} != 0 and {c} == {c}", c = value.code), AND)
    } else {
        Py::boolean(format!("_js_truthy({})", value.code), ATOM)
    }
}

/// J87: look through parentheses only (a type assertion or `!` proves nothing).
fn strip_parens<'b, 'a>(e: &'b Expression<'a>) -> &'b Expression<'a> {
    match e {
        Expression::ParenthesizedExpression(p) => strip_parens(&p.expression),
        other => other,
    }
}

/// `exits` for `types::completes` (J87).
pub(crate) fn exits_pub(s: &Statement<'_>) -> bool {
    exits(s)
}

/// Look through parentheses and type-only wrappers.
fn strip<'b, 'a>(e: &'b Expression<'a>) -> &'b Expression<'a> {
    match e {
        Expression::ParenthesizedExpression(p) => strip(&p.expression),
        Expression::TSAsExpression(x) => strip(&x.expression),
        Expression::TSSatisfiesExpression(x) => strip(&x.expression),
        Expression::TSNonNullExpression(x) => strip(&x.expression),
        Expression::TSTypeAssertion(x) => strip(&x.expression),
        other => other,
    }
}

fn is_nullish_literal(e: &Expression<'_>) -> bool {
    match strip(e) {
        Expression::NullLiteral(_) => true,
        Expression::Identifier(id) => id.name == "undefined",
        _ => false,
    }
}

/// J90-P: `(v) => Object.entries(v)` (casts allowed): one plain parameter, an expression body
/// that is exactly that call of it.
fn is_entries_alias(a: &ArrowFunctionExpression<'_>) -> bool {
    if a.params.items.len() != 1 || a.params.rest.is_some() {
        return false;
    }
    let BindingPattern::BindingIdentifier(param) = &a.params.items[0].pattern else {
        return false;
    };
    if matches!(&a.body, ArrowFunctionBody::FunctionBody(_)) {
        return false;
    }
    let Some(body) = a.body.as_expression() else {
        return false;
    };
    let Expression::CallExpression(c) = strip(body) else {
        return false;
    };
    !c.optional
        && matches!(strip(&c.callee), Expression::StaticMemberExpression(m)
            if !m.optional && m.property.name == "entries"
                && matches!(strip(&m.object), Expression::Identifier(o) if o.name == "Object"))
        && matches!(c.arguments.as_slice(), [arg]
            if matches!(arg.as_expression().map(strip), Some(Expression::Identifier(x)) if x.name == param.name))
}

fn is_entries_call(e: &Expression<'_>) -> bool {
    matches!(strip(e), Expression::CallExpression(c)
        if c.arguments.is_empty()
            && matches!(strip(&c.callee), Expression::StaticMemberExpression(m) if m.property.name == "entries"))
}

fn is_array_index(key: &str) -> bool {
    !key.is_empty()
        && key.bytes().all(|b| b.is_ascii_digit())
        && (key == "0" || !key.starts_with('0'))
}

fn statement_kind(s: &Statement<'_>) -> &'static str {
    match s {
        Statement::ClassDeclaration(_) => "class",
        Statement::LabeledStatement(_) => "labelled statement",
        Statement::ThrowStatement(_) => "throw",
        Statement::TryStatement(_) => "try",
        Statement::SwitchStatement(_) => "switch",
        Statement::DoWhileStatement(_) => "do-while",
        Statement::ForStatement(_) => "C-style for loop",
        Statement::ForInStatement(_) => "for-in",
        Statement::WithStatement(_) => "with",
        Statement::DebuggerStatement(_) => "debugger",
        Statement::TSEnumDeclaration(_) => "enum",
        Statement::ExportDefaultDeclaration(_) => "export default",
        Statement::ExportAllDeclaration(_) => "export *",
        Statement::ExpressionStatement(_) => "top-level statement",
        Statement::IfStatement(_) | Statement::WhileStatement(_) | Statement::ForOfStatement(_) => {
            "top-level statement"
        }
        _ => "statement",
    }
}

/// Why a regex is refused: the text after `unsupported ` in the diagnostic.
const REGEX_SYNTAX: &str = "regex syntax";
/// J89-4a: JS's `\s`, every code unit `/\s/` matches (pinned against Node in `tests/g3.rs`).
const JS_SPACE_CLASS: &str = "[\\t\\n\\u000b\\u000c\\r \\u00a0\\u1680\\u2000-\\u200a\\u2028\\u2029\\u202f\\u205f\\u3000\\ufeff]";
/// J89-4a: JS's `\S`, the complement of `JS_SPACE_CLASS`.
const JS_NON_SPACE_CLASS: &str = "[^\\t\\n\\u000b\\u000c\\r \\u00a0\\u1680\\u2000-\\u200a\\u2028\\u2029\\u202f\\u205f\\u3000\\ufeff]";

/// Deepest group nesting accepted: Python's `re` parser recurses per group, so a deep enough
/// nesting is a `RecursionError` at import rather than a pattern.
const REGEX_MAX_DEPTH: usize = 64;

/// G6-18 (J94-9P): the fewest parts a template literal joins with one `"".join` instead of a
/// `+` chain (measured: from five parts the join is faster pure and compiled).
const TEMPLATE_JOIN_MIN: usize = 5;

/// Largest `{n,m}` bound accepted: past `re`'s MAXREPEAT a bound is an error at import.
const REGEX_MAX_REPEAT: u32 = 65_535;

/// Stands for a `${...}` substitution while a `new RegExp(`...`)` template is translated (J86): a
/// private-use plane-15 character, accepted only as the whole body of a `{n}` repeat count.
const REGEX_HOLE: char = '\u{F0000}';

fn regex_hole_misplaced() -> String {
    "RegExp substitution anywhere but a whole {n} repeat count".to_string()
}

/// The code unit of a `\xHH` (2 digits) or `\uHHHH` (4 digits) escape starting at `chars[at]`
/// (the `x` or `u`), or None when the digits are not there (Annex B would read it as a literal
/// letter, which is refused rather than relied on).
/// J103-U6 (B6): every literal of a regex's source is ASCII: no character past U+007F, and no
/// `\xHH` / `\uHHHH` escape naming one.
fn ascii_pattern(pattern: &str) -> bool {
    let chars: Vec<char> = pattern.chars().collect();
    let mut i = 0;
    while i < chars.len() {
        if !chars[i].is_ascii() {
            return false;
        }
        if chars[i] == '\\' {
            if matches!(chars.get(i + 1), Some('x' | 'u'))
                && hex_escape(&chars, i + 1).is_none_or(|unit| unit >= 0x80)
            {
                return false;
            }
            i += 1;
        }
        i += 1;
    }
    true
}

fn hex_escape(chars: &[char], at: usize) -> Option<u16> {
    let width = if chars.get(at) == Some(&'x') { 2 } else { 4 };
    let digits: String = chars.get(at + 1..at + 1 + width)?.iter().collect();
    if digits.len() != width || !digits.chars().all(|c| c.is_ascii_hexdigit()) {
        return None;
    }
    u16::from_str_radix(&digits, 16).ok()
}

/// One member of a character class, as written in the translation.
struct ClassAtom {
    text: String,
    /// The single UTF-16 code unit it matches, or None for a class escape (`\d`, `\w`).
    unit: Option<u16>,
    /// An unescaped `-`, which may join two members into a range.
    dash: bool,
}

/// J103-UX3 (review 2, M5): what `translate_regex` knows of one open group (or of the whole
/// pattern) while it reads it.
#[derive(Default)]
struct RegexWidth {
    /// The least width of the alternatives already closed by a `|`.
    least: Option<u64>,
    /// The least width of the alternative being read.
    cur: u64,
    /// A capture group is inside it.
    capture: bool,
    /// It is a capture group itself.
    own: bool,
    /// The alternative being read can match something that is not empty.
    cur_some: bool,
    /// An alternative already closed can.
    some: bool,
    /// An alternative already closed can match the empty string.
    empty_alt: bool,
    /// Some empty match of it is tried before a match that is not empty: an alternative that
    /// can be empty stands before one that can be more, or a lazy repeat can take nothing.
    empty_first: bool,
}

impl RegexWidth {
    /// The alternative being read ends (a `|`, or the group's `)`).
    fn alternative(&mut self) {
        if self.empty_alt && self.cur_some {
            self.empty_first = true;
        }
        if self.cur == 0 {
            self.empty_alt = true;
        }
        self.least = Some(self.least.map_or(self.cur, |least| least.min(self.cur)));
        self.some |= self.cur_some;
        self.cur = 0;
        self.cur_some = false;
    }
}

const REGEX_EMPTY_REPEAT: &str = "regex group under a quantifier that can match the empty string before something longer (JS gives up an iteration that matched nothing and tries the group's next alternative; Python's re keeps it and stops)";
const REGEX_EMPTY_CAPTURE: &str = "regex capture group in a repeat that can match the empty string (JS gives up an iteration that matched nothing, so the group keeps what it captured before; Python's re records the empty match)";
const REGEX_CAPTURE_REPEATED: &str = "regex capture group inside a repeated group (JS clears it at each iteration; Python's re keeps what an earlier iteration captured)";

/// One more term of least width `width` in the alternative being read; `some`: it can match
/// something that is not empty.
fn regex_term(widths: &mut [RegexWidth], width: u64, some: bool) {
    let open = widths.last_mut().expect("the pattern's frame");
    open.cur = open.cur.saturating_add(width);
    open.cur_some |= some;
}

/// The term just read (least width `width`) is repeated at least `least` times.
fn regex_repeat(widths: &mut [RegexWidth], width: u64, least: u64) {
    let open = widths.last_mut().expect("the pattern's frame");
    open.cur = open
        .cur
        .saturating_sub(width)
        .saturating_add(width.saturating_mul(least));
}

/// A JS regex (no flags) as a Python `re` pattern compiled with `re.ASCII`, or the reason it is
/// refused. The pattern is parsed against a whitelist grammar, not passed through: every pattern
/// this returns is valid in JS without flags, means the same in both engines, and compiles under
/// `re` (J85-R2 L3). Anything else (syntax whose meaning differs, Annex B leniencies such as a
/// bare `{` or a quantified lookahead, and patterns JS itself rejects) is refused here, at
/// compile time, rather than surfacing as `re.error` when the module is imported.
pub fn translate_regex(pattern: &str) -> Result<String, String> {
    let chars: Vec<char> = pattern.chars().collect();
    let syntax = || REGEX_SYNTAX.to_string();
    let mut out = String::new();
    // Open groups: whether each is a lookaround (which takes no quantifier once closed).
    let mut groups: Vec<bool> = Vec::new();
    // J86: inside a lookbehind only single-width atoms are accepted, so its width is fixed (what
    // Python's `re` requires) and matching it backwards (JS) or forwards (Python) is the same.
    let mut in_lookbehind = false;
    // The previous term is an atom a quantifier may follow, and it has not been quantified yet.
    let mut quantifiable = false;
    // J103-UX3 (review 2, M5): the least width of what is being read, per open group and for the
    // whole pattern, and of the previous term; for a group just closed, whether a capture group
    // is inside it.
    let mut widths: Vec<RegexWidth> = vec![RegexWidth::default()];
    let mut last: u64 = 0;
    // (a capture group is inside it, it is or holds one, an empty match of it is tried first)
    let mut last_group: Option<(bool, bool, bool)> = None;
    let mut i = 0;
    while i < chars.len() {
        let c = chars[i];
        match c {
            '\\' => {
                let next = *chars.get(i + 1).ok_or_else(syntax)?;
                i += 1;
                quantifiable = true;
                last = u64::from(next != 'b');
                last_group = None;
                regex_term(&mut widths, last, last == 1);
                match next {
                    'd' => out.push_str("[0-9]"),
                    'w' => out.push_str("[A-Za-z0-9_]"),
                    'D' => out.push_str("[^0-9]"),
                    'W' => out.push_str("[^A-Za-z0-9_]"),
                    // J89-4a: JS's `\s` (WhiteSpace and LineTerminator), spelled out: Python's
                    // `\s` adds U+001C-U+001F and U+0085 and leaves out U+FEFF.
                    's' => out.push_str(JS_SPACE_CLASS),
                    'S' => out.push_str(JS_NON_SPACE_CLASS),
                    'b' => {
                        out.push_str("\\b");
                        quantifiable = false;
                    }
                    // Python's `\B` never matches in an empty string; JS's does (`/\B/.test('')`).
                    'B' => {
                        return Err(
                            "regex \\B, which Python's re does not match in an empty string"
                                .to_string(),
                        );
                    }
                    'n' | 'r' | 't' => {
                        out.push('\\');
                        out.push(next);
                    }
                    // J86: `\xHH` and `\uHHHH`, one UTF-16 code unit each (no `u` flag).
                    'x' | 'u' => {
                        let unit = hex_escape(&chars, i).ok_or_else(syntax)?;
                        out.push_str(&format!("\\u{unit:04x}"));
                        i += if next == 'x' { 2 } else { 4 };
                    }
                    '/' => out.push('/'),
                    c if "^$\\.*+?()[]{}|-".contains(c) => {
                        out.push('\\');
                        out.push(c);
                    }
                    _ => return Err(syntax()),
                }
            }
            '[' => {
                i = regex_class(&chars, i, &mut out)?;
                quantifiable = true;
                last = 1;
                last_group = None;
                regex_term(&mut widths, last, true);
            }
            '(' => {
                if in_lookbehind {
                    return Err("regex group inside a lookbehind".to_string());
                }
                out.push('(');
                let lookahead = if chars.get(i + 1) == Some(&'?') {
                    let kind = *chars.get(i + 2).ok_or_else(syntax)?;
                    if kind == '<' && matches!(chars.get(i + 3), Some('=' | '!')) {
                        // J86: a lookbehind (not a named group, which stays refused).
                        out.push('?');
                        out.push('<');
                        out.push(chars[i + 3]);
                        i += 3;
                        in_lookbehind = true;
                        groups.push(true);
                        widths.push(RegexWidth::default());
                        if groups.len() > REGEX_MAX_DEPTH {
                            return Err(format!(
                                "regex nesting deeper than {REGEX_MAX_DEPTH} groups"
                            ));
                        }
                        quantifiable = false;
                        i += 1;
                        continue;
                    }
                    if !matches!(kind, ':' | '=' | '!') {
                        return Err(syntax());
                    }
                    out.push('?');
                    out.push(kind);
                    i += 2;
                    widths.push(RegexWidth::default());
                    kind != ':'
                } else {
                    widths.push(RegexWidth {
                        own: true,
                        ..RegexWidth::default()
                    });
                    false
                };
                groups.push(lookahead);
                if groups.len() > REGEX_MAX_DEPTH {
                    return Err(format!(
                        "regex nesting deeper than {REGEX_MAX_DEPTH} groups"
                    ));
                }
                quantifiable = false;
            }
            ')' => {
                let lookahead = groups.pop().ok_or_else(|| {
                    "regex `)` without a matching `(`, a SyntaxError in JS".to_string()
                })?;
                in_lookbehind = false;
                out.push(')');
                quantifiable = !lookahead;
                let mut closed = widths.pop().expect("a frame per open group");
                closed.alternative();
                last = if lookahead {
                    0
                } else {
                    closed.least.unwrap_or(0)
                };
                // A group that is never empty has no empty match to try first.
                let empty_first = !lookahead && last == 0 && closed.empty_first;
                last_group = (!lookahead).then_some((
                    closed.capture,
                    closed.capture || closed.own,
                    empty_first,
                ));
                regex_term(&mut widths, last, !lookahead && closed.some);
                let open = widths.last_mut().expect("the pattern's frame");
                open.capture |= closed.capture || closed.own;
                open.empty_first |= empty_first;
            }
            '|' | '^' | '$' if in_lookbehind => {
                return Err(format!("regex `{c}` inside a lookbehind"));
            }
            '|' => {
                out.push('|');
                quantifiable = false;
                widths
                    .last_mut()
                    .expect("the pattern's frame")
                    .alternative();
            }
            '^' => {
                out.push('^');
                quantifiable = false;
            }
            '$' => {
                out.push_str("\\Z");
                quantifiable = false;
            }
            '.' => {
                out.push_str("[^\\n\\r\\u2028\\u2029]");
                quantifiable = true;
                last = 1;
                last_group = None;
                regex_term(&mut widths, last, true);
            }
            '*' | '+' | '?' | '{' if in_lookbehind => {
                return Err(format!("regex quantifier `{c}` inside a lookbehind"));
            }
            '*' | '+' | '?' | '{' => {
                if !quantifiable {
                    return Err(format!("regex quantifier `{c}` with nothing to repeat"));
                }
                // (least count, greatest count; `None`: no bound.)
                let mut counts: (u64, Option<u64>) = match c {
                    '*' => (0, None),
                    '+' => (1, None),
                    _ => (0, Some(1)),
                };
                if c == '{' {
                    let close = (i..chars.len())
                        .find(|&j| chars[j] == '}')
                        .ok_or_else(syntax)?;
                    let body: String = chars[i + 1..close].iter().collect();
                    if body == REGEX_HOLE.to_string() {
                        // J86: `{${n}}`, the count supplied at run time.
                        out.push('{');
                        out.push(REGEX_HOLE);
                        out.push('}');
                        // An exact count known at run time: 0 or more, the same least and most.
                        if matches!(last_group, Some((true, ..))) {
                            return Err(REGEX_CAPTURE_REPEATED.to_string());
                        }
                        regex_repeat(&mut widths, last, 0);
                        i = close + 1;
                        if chars.get(i) == Some(&'?') {
                            out.push('?');
                            i += 1;
                        }
                        quantifiable = false;
                        continue;
                    }
                    let (min, max) = match body.split_once(',') {
                        None => (body.as_str(), Some(body.as_str())),
                        Some((min, "")) => (min, None),
                        Some((min, max)) => (min, Some(max)),
                    };
                    let bound = |text: &str| -> Result<u32, String> {
                        if text.is_empty() || !text.bytes().all(|b| b.is_ascii_digit()) {
                            return Err(syntax());
                        }
                        match text.parse::<u32>() {
                            Ok(n) if n <= REGEX_MAX_REPEAT => Ok(n),
                            _ => Err(format!("regex repeat count above {REGEX_MAX_REPEAT}")),
                        }
                    };
                    let min = bound(min)?;
                    let max = max.map(bound).transpose()?;
                    if max.is_some_and(|max| min > max) {
                        return Err(format!(
                            "regex repeat {{{body}}} with min above max, a SyntaxError in JS"
                        ));
                    }
                    out.push('{');
                    out.push_str(&body);
                    out.push('}');
                    counts = (u64::from(min), max.map(u64::from));
                    i = close;
                } else {
                    out.push(c);
                }
                let exact = counts.1 == Some(counts.0);
                if chars.get(i + 1) == Some(&'?') {
                    out.push('?');
                    i += 1;
                    // A lazy repeat that can take nothing tries that first.
                    if !exact && last.saturating_mul(counts.0) == 0 {
                        widths.last_mut().expect("the pattern's frame").empty_first = true;
                    }
                }
                quantifiable = false;
                if let Some((nested, captures, empty_first)) = last_group {
                    // An iteration that matched nothing: JS gives it up once the least count
                    // is met (RepeatMatcher's empty check) and goes on to the group's next way
                    // to match; `re` keeps it and stops. The two agree when every match of the
                    // group that is not empty is tried before any empty one, and nothing is
                    // captured in it.
                    if last == 0 && !exact {
                        if captures {
                            return Err(REGEX_EMPTY_CAPTURE.to_string());
                        }
                        if empty_first {
                            return Err(REGEX_EMPTY_REPEAT.to_string());
                        }
                    }
                    // JS clears a group's captures at each iteration; `re` keeps them.
                    if nested && counts.1 != Some(0) && counts.1 != Some(1) {
                        return Err(REGEX_CAPTURE_REPEATED.to_string());
                    }
                }
                regex_repeat(&mut widths, last, counts.0);
            }
            ']' | '}' => return Err(syntax()),
            REGEX_HOLE => return Err(regex_hole_misplaced()),
            // Without the `u` flag JS reads the pattern as UTF-16 code units, so an astral
            // literal is two units (in a class, two members). The subject is split the same
            // way at match time (`_js_code_units`), so `.` and `[^x]` match one unit, as in JS.
            c if c as u32 >= 0x10000 => {
                let mut units = [0u16; 2];
                for unit in c.encode_utf16(&mut units) {
                    out.push_str(&format!("\\u{unit:04x}"));
                }
                quantifiable = true;
                last = 1;
                last_group = None;
                regex_term(&mut widths, last, true);
            }
            _ => {
                out.push(c);
                quantifiable = true;
                last = 1;
                last_group = None;
                regex_term(&mut widths, last, true);
            }
        }
        i += 1;
    }
    if !groups.is_empty() {
        return Err("regex `(` without a matching `)`, a SyntaxError in JS".to_string());
    }
    Ok(out)
}

/// The class opening at `chars[open]`, written to `out`; returns the index of its closing `]`.
fn regex_class(chars: &[char], open: usize, out: &mut String) -> Result<usize, String> {
    let syntax = || REGEX_SYNTAX.to_string();
    let mut i = open + 1;
    out.push('[');
    if chars.get(i) == Some(&'^') {
        out.push('^');
        i += 1;
    }
    // `[]` and `[^]` mean "nothing" and "anything" in JS and are errors in `re`.
    if chars.get(i) == Some(&']') {
        return Err(syntax());
    }
    let mut atoms: Vec<ClassAtom> = Vec::new();
    loop {
        let c = *chars.get(i).ok_or_else(syntax)?;
        match c {
            ']' => break,
            // Doubled, these are set operations under the `v` flag and warnings in `re`.
            '&' | '~' | '|' | '-' if chars.get(i + 1) == Some(&c) => return Err(syntax()),
            '\\' => {
                let next = *chars.get(i + 1).ok_or_else(syntax)?;
                i += 1;
                let (text, unit) = match next {
                    'd' => ("0-9".to_string(), None),
                    'w' => ("A-Za-z0-9_".to_string(), None),
                    'b' => ("\\b".to_string(), Some(0x08)),
                    'n' => ("\\n".to_string(), Some(0x0a)),
                    'r' => ("\\r".to_string(), Some(0x0d)),
                    't' => ("\\t".to_string(), Some(0x09)),
                    // J86: `\xHH` and `\uHHHH`, one code unit each.
                    'x' | 'u' => {
                        let unit = hex_escape(chars, i).ok_or_else(syntax)?;
                        i += if next == 'x' { 2 } else { 4 };
                        (format!("\\u{unit:04x}"), Some(unit))
                    }
                    '/' => ("/".to_string(), Some(u16::from(b'/'))),
                    c if "^$\\.*+?()[]{}|-".contains(c) => (format!("\\{c}"), Some(c as u16)),
                    _ => return Err(syntax()),
                };
                atoms.push(ClassAtom {
                    text,
                    unit,
                    dash: false,
                });
            }
            '[' => atoms.push(ClassAtom {
                text: "\\[".to_string(),
                unit: Some(u16::from(b'[')),
                dash: false,
            }),
            REGEX_HOLE => return Err(regex_hole_misplaced()),
            c => {
                let mut units = [0u16; 2];
                let encoded = c.encode_utf16(&mut units);
                let astral = encoded.len() == 2;
                for &unit in encoded.iter() {
                    atoms.push(ClassAtom {
                        text: if astral {
                            format!("\\u{unit:04x}")
                        } else {
                            c.to_string()
                        },
                        unit: Some(unit),
                        dash: c == '-',
                    });
                }
            }
        }
        i += 1;
    }
    let mut k = 0;
    while k < atoms.len() {
        let is_range = k + 2 < atoms.len() && atoms[k + 1].dash && !atoms[k].dash;
        if !is_range {
            out.push_str(&atoms[k].text);
            k += 1;
            continue;
        }
        let (Some(lo), Some(hi)) = (atoms[k].unit, atoms[k + 2].unit) else {
            // `[a-\d]` is three members in JS (Annex B) and an error in `re`.
            return Err("regex class escape as a range endpoint".to_string());
        };
        if lo > hi {
            return Err(format!(
                "regex range out of order in UTF-16 code units (\\u{lo:04x}-\\u{hi:04x}), a SyntaxError in JS"
            ));
        }
        out.push_str(&atoms[k].text);
        out.push('-');
        out.push_str(&atoms[k + 2].text);
        k += 3;
        // A `-` straight after a range, not last: JS and `re` read `[a-c-e]` alike, but only by
        // grammar details this translator does not lean on.
        if k + 1 < atoms.len() && atoms[k].dash {
            return Err(syntax());
        }
    }
    out.push(']');
    Ok(i)
}

/// J90-P6: `name(arg, ...)` spanning all of `code`: the name and the top-level arguments, split at
/// commas outside brackets and string literals. `None` for anything else (a call followed by more
/// code, a keyword argument, a starred argument, an unbalanced text).
fn split_call(code: &str) -> Option<(&str, Vec<String>)> {
    let open = code.find('(')?;
    let name = &code[..open];
    if name.is_empty() || !name.chars().all(|c| c.is_ascii_alphanumeric() || c == '_') {
        return None;
    }
    let inner = code[open + 1..].strip_suffix(')')?;
    let mut args = Vec::new();
    let mut depth = 0i32;
    let mut quote: Option<char> = None;
    let mut escaped = false;
    let mut start = 0;
    for (i, c) in inner.char_indices() {
        if let Some(q) = quote {
            if escaped {
                escaped = false;
            } else if c == '\\' {
                escaped = true;
            } else if c == q {
                quote = None;
            }
            continue;
        }
        match c {
            '"' | '\'' => quote = Some(c),
            '(' | '[' | '{' => depth += 1,
            ')' | ']' | '}' => {
                depth -= 1;
                if depth < 0 {
                    return None;
                }
            }
            ',' if depth == 0 => {
                args.push(inner[start..i].trim().to_string());
                start = i + 1;
            }
            _ => {}
        }
    }
    if depth != 0 || quote.is_some() {
        return None;
    }
    let last = inner[start..].trim();
    if !last.is_empty() {
        args.push(last.to_string());
    }
    if args
        .iter()
        .any(|a| a.is_empty() || a.starts_with('*') || is_keyword_arg(a))
    {
        return None;
    }
    Some((name, args))
}

/// `name=value` at the top level of an argument (not `==`, `<=`, `>=`, `!=`, `:=`).
fn is_keyword_arg(arg: &str) -> bool {
    let head: String = arg
        .chars()
        .take_while(|c| c.is_ascii_alphanumeric() || *c == '_')
        .collect();
    !head.is_empty() && arg[head.len()..].starts_with('=') && !arg[head.len()..].starts_with("==")
}

/// J94-4P: the statement(s) of `t += r` for a local `t`, `value` being `arith`'s `t + r`. Two
/// proven `str`s are appended in place (`t += r`: CPython's and mypyc's append, which may grow `t`
/// where it stands; `t = _js_cat(t, r)` copies `t` on every call, quadratic in a loop). Where
/// `arith` wrote `_js_cat(t, r)` (neither end known safe) and `r` is a name or a literal, `_js_cat`'s
/// own test (a lead surrogate ending `t` and a trail surrogate starting `r`, `t[-1:]` / `r[:1]`
/// being `""` for an empty side, below every bound) chooses between its join and the append, so
/// the answer is `_js_cat`'s; an `r` that is one code point (`one`) is tested as it is. Any other
/// value is `t = value`, as before.
fn str_append(p: &str, target: &Py, right: &Py, value: &Py, one: bool) -> Vec<String> {
    let t = &target.code;
    let r = &right.code;
    if value.is_str && is_name(t) {
        if value.code == format!("_js_cat({t}, {r})") && simple_operand(r) {
            // `r` one code point (`one`: a for-of `const` over a proven `str`) is its own `r[:1]`.
            let first = if one { r.clone() } else { format!("{r}[:1]") };
            return vec![
                format!(
                    "{p}if _JS_TRAIL_MIN <= {first} <= _JS_TRAIL_MAX and _JS_LEAD_MIN <= {t}[-1:] <= _JS_LEAD_MAX:"
                ),
                format!("{p}    {t} = _js_cat({t}, {r})"),
                format!("{p}else:"),
                format!("{p}    {t} += {r}"),
            ];
        }
        if value.code == format!("{} + {}", target.at(ADD), right.at(ADD + 1)) {
            return vec![format!("{p}{t} += {r}")];
        }
    }
    vec![format!("{p}{t} = {}", value.code)]
}

/// J90-P6: an operand `hot` may read twice: a Python name (never a keyword other than the three
/// constants), an int or float literal, or a plain double-quoted string literal. Reading one runs
/// no code, so a second read gives the same value.
fn simple_operand(code: &str) -> bool {
    matches!(code, "True" | "False" | "None")
        || is_name(code)
        || is_int_literal(code)
        || is_float_literal(code)
        || is_str_literal(code)
}

/// J90-PF: a value a statement expansion may store after its guard: a `simple_operand`, or a list
/// display of them (`[row]`), whose evaluation reads names and runs no code.
fn simple_value(code: &str) -> bool {
    if simple_operand(code) {
        return true;
    }
    let Some(inner) = code.strip_prefix('[').and_then(|c| c.strip_suffix(']')) else {
        return false;
    };
    !inner.trim().is_empty()
        && !inner.contains(['[', ']', '(', ')', '"', '\''])
        && inner.split(',').all(|item| simple_operand(item.trim()))
}

/// A Python name, never a keyword.
fn is_name(code: &str) -> bool {
    let mut chars = code.chars();
    chars
        .next()
        .is_some_and(|c| c.is_ascii_alphabetic() || c == '_')
        && chars.all(|c| c.is_ascii_alphanumeric() || c == '_')
        && !is_py_keyword(code)
}

fn is_int_literal(code: &str) -> bool {
    let digits = code.strip_prefix('-').unwrap_or(code);
    !digits.is_empty() && digits.chars().all(|c| c.is_ascii_digit())
}

fn is_float_literal(code: &str) -> bool {
    let body = code.strip_prefix('-').unwrap_or(code);
    !body.is_empty()
        && body.chars().next().is_some_and(|c| c.is_ascii_digit())
        && body
            .chars()
            .all(|c| c.is_ascii_digit() || matches!(c, '.' | 'e' | 'E' | '+' | '-'))
}

/// A `py_str` literal: `"`, then no unescaped `"` until the closing one.
fn is_str_literal(code: &str) -> bool {
    let Some(body) = code.strip_prefix('"').and_then(|b| b.strip_suffix('"')) else {
        return false;
    };
    let mut escaped = false;
    for c in body.chars() {
        if escaped {
            escaped = false;
        } else if c == '\\' {
            escaped = true;
        } else if c == '"' {
            return false;
        }
    }
    !escaped
}

/// J90-P7 (#316 G4): mypyc 2.4.1 cannot compile a method of a non-native class whose body holds a
/// nested function or lambda that captures a variable (an internal error, mypyc/mypyc#1205; fixed
/// by python/mypy#22237, not in a release). Every class ts2py writes is non-native under mypyc, so a
/// method holding a `def` or a `lambda` is written as a module-level function
/// `_js_method_<Class>_<name>` right after the class, and the method forwards to it with the same
/// parameters: the same body, the same `self`, run in the same order. ts2py emits no `super()`
/// (whose `__class__` cell would not survive the move), and refuses a TypeScript name with a
/// `_js_` prefix, so the new name cannot meet one from the source. A class written inside a
/// function (indented) is left as it is.
fn hoist_closure_methods(lines: Vec<String>) -> Vec<String> {
    let Some(at) = lines.iter().position(|l| l.starts_with("class ")) else {
        return lines;
    };
    let class = lines[at]["class ".len()..]
        .split(['(', ':'])
        .next()
        .unwrap_or("")
        .to_string();
    // Split the class body into member chunks: each starts at a `    def` (with the decorator line
    // before it, when there is one).
    // J103-UM4: a kept method is an `async def` member.
    let is_def = |l: &str| l.starts_with("    def ") || l.starts_with("    async def ");
    let mut head: Vec<String> = lines[..=at].to_vec();
    let mut chunks: Vec<Vec<String>> = Vec::new();
    let mut i = at + 1;
    while i < lines.len() {
        let line = &lines[i];
        let starts = is_def(line)
            || (line.starts_with("    @") && lines.get(i + 1).is_some_and(|n| is_def(n)));
        if starts {
            let mut chunk = vec![line.clone()];
            if line.starts_with("    @") {
                i += 1;
                chunk.push(lines[i].clone());
            }
            i += 1;
            while i < lines.len() && (lines[i].is_empty() || lines[i].starts_with("        ")) {
                chunk.push(lines[i].clone());
                i += 1;
            }
            chunks.push(chunk);
        } else if chunks.is_empty() {
            head.push(line.clone());
            i += 1;
        } else {
            // Anything else after the first member: keep the class as written.
            return lines;
        }
    }
    let nested = |chunk: &[String]| {
        chunk.iter().skip_while(|l| !is_def(l)).skip(1).any(|l| {
            let t = l.trim_start();
            t.starts_with("def ") || has_word(l, "lambda")
        })
    };
    let mut body: Vec<String> = head;
    let mut after: Vec<String> = Vec::new();
    for chunk in chunks {
        if !nested(&chunk) {
            body.extend(chunk);
            continue;
        }
        let d = chunk.iter().position(|l| is_def(l)).expect("a def");
        let header = &chunk[d];
        // J103-UM4: an `async def` member forwards to an `async def` function it awaits (a
        // coroutine awaited at once runs in the caller's turn: no loop turn is added).
        let is_async = header.starts_with("    async def ");
        let prefix = if is_async {
            "    async def "
        } else {
            "    def "
        };
        let key = header[prefix.len()..]
            .split('(')
            .next()
            .unwrap_or("")
            .to_string();
        let open = header.find('(').expect("(");
        let close = header.rfind(')').expect(")");
        let params = &header[open + 1..close];
        let tail = &header[close..];
        let fname = format!("_js_method_{class}_{key}");
        let forward: Vec<String> = split_params(params)
            .into_iter()
            .filter(|p| *p != "*_")
            .map(|p| p.split('=').next().unwrap_or("").trim().to_string())
            .collect();
        // The method: its decorator and header as written, one forwarding line.
        body.extend(chunk[..=d].iter().cloned());
        let awaited = if is_async { "await " } else { "" };
        body.push(format!(
            "        return {awaited}{fname}({})",
            forward.join(", ")
        ));
        // The function: the same header under the new name, the body one level out.
        let trailing: Vec<&String> = chunk[d + 1..].iter().collect();
        let blank = trailing.iter().rev().take_while(|l| l.is_empty()).count();
        after.push(String::new());
        after.push(String::new());
        let returns = tail.trim_start_matches(')').trim_end_matches(':');
        let def = if is_async { "async def" } else { "def" };
        after.push(format!("{def} {fname}({params}){returns}:"));
        for l in &trailing[..trailing.len() - blank] {
            after.push(if l.is_empty() {
                String::new()
            } else {
                l[4..].to_string()
            });
        }
        for _ in 0..blank {
            body.push(String::new());
        }
    }
    // Keep the blank lines that separated members in the class as the source had them.
    let mut out = body;
    while out.last().is_some_and(String::is_empty) {
        out.pop();
    }
    out.extend(after);
    out
}

/// A parameter list split at its top-level commas.
fn split_params(params: &str) -> Vec<&str> {
    let mut out = Vec::new();
    let mut depth = 0i32;
    let mut from = 0;
    for (i, c) in params.char_indices() {
        match c {
            '(' | '[' | '{' => depth += 1,
            ')' | ']' | '}' => depth -= 1,
            ',' if depth == 0 => {
                out.push(params[from..i].trim());
                from = i + 1;
            }
            _ => {}
        }
    }
    if !params[from..].trim().is_empty() {
        out.push(params[from..].trim());
    }
    out
}

/// `word` appears in `line` as a whole identifier.
fn has_word(line: &str, word: &str) -> bool {
    let ident = |c: char| c.is_ascii_alphanumeric() || c == '_';
    line.match_indices(word).any(|(at, _)| {
        !line[..at].chars().next_back().is_some_and(ident)
            && !line[at + word.len()..].chars().next().is_some_and(ident)
    })
}

/// J94-4P: `^[C]+` as `("lstrip", C)` and `[C]+$` as `("rstrip", C)`, for a class `C` that lists
/// characters one by one: a space, a printable ASCII character other than `\\ ] [ ^ -`, or one of
/// the escapes `\\t \\n \\r \\f \\v`. Anything else (a range, a negation, a class escape, an empty
/// class, another quantifier) is None.
/// J94-7P (G6-16): with the `g` flag, only `^[C]+|[C]+$` (the same `C` twice) is taken, as
/// `("strip", C)`; a one-sided form keeps G6-5's no-flag condition.
fn strip_class(pattern: &str, global: bool) -> Option<(&'static str, String)> {
    let (side, class) = if global {
        let (left, right) = pattern.split_once("]+|[")?;
        let class = left.strip_prefix("^[")?;
        (class == right.strip_suffix("]+$")?).then_some(())?;
        ("strip", class)
    } else if let Some(rest) = pattern.strip_prefix("^[") {
        ("lstrip", rest.strip_suffix("]+")?)
    } else {
        ("rstrip", pattern.strip_prefix('[')?.strip_suffix("]+$")?)
    };
    let mut chars = String::new();
    let mut it = class.chars();
    while let Some(c) = it.next() {
        let ch = match c {
            '\\' => match it.next()? {
                't' => '\t',
                'n' => '\n',
                'r' => '\r',
                'f' => '\u{0c}',
                'v' => '\u{0b}',
                _ => return None,
            },
            ' ' => ' ',
            c if c.is_ascii_graphic() && !"\\][^-".contains(c) => c,
            _ => return None,
        };
        chars.push(ch);
    }
    (!chars.is_empty()).then_some((side, chars))
}

/// The text between a call's parentheses is one balanced expression (no `), (` splitting it
/// into two), and not empty.
fn one_expression(inner: &str) -> bool {
    let mut depth = 0i32;
    let mut quote: Option<char> = None;
    let mut escaped = false;
    for ch in inner.chars() {
        if let Some(q) = quote {
            if escaped {
                escaped = false;
            } else if ch == '\\' {
                escaped = true;
            } else if ch == q {
                quote = None;
            }
            continue;
        }
        match ch {
            '"' | '\'' => quote = Some(ch),
            '(' | '[' | '{' => depth += 1,
            ')' | ']' | '}' => {
                depth -= 1;
                if depth < 0 {
                    return false;
                }
            }
            _ => {}
        }
    }
    depth == 0 && quote.is_none() && !inner.is_empty()
}

/// J94-4P: an object literal whose every property is `key: value` (or the shorthand) for an
/// identifier or string key other than `__proto__`: no spread, method, accessor or computed key,
/// so it builds a plain object whose prototype is `Object.prototype`, a `dict` in Python.
fn plain_object(o: &ObjectExpression<'_>) -> bool {
    o.properties.iter().all(|p| {
        let ObjectPropertyKind::ObjectProperty(p) = p else {
            return false;
        };
        if p.computed || p.method || p.kind != PropertyKind::Init {
            return false;
        }
        match &p.key {
            PropertyKey::StaticIdentifier(key) => key.name != "__proto__",
            PropertyKey::StringLiteral(key) => key.value != "__proto__",
            _ => false,
        }
    })
}

/// J94-4 (#316 G6): an object literal whose every property is `key: name` (or the shorthand
/// `name`) for an identifier key other than `__proto__` and an identifier value: each key and the
/// name it holds. `None` for anything else (a spread, a computed or quoted key, a method, any
/// other value), so only a plain table of functions is a `fn_objects` entry.
fn fn_table(o: &ObjectExpression<'_>) -> Option<HashMap<String, String>> {
    let mut table = HashMap::new();
    for p in &o.properties {
        let ObjectPropertyKind::ObjectProperty(p) = p else {
            return None;
        };
        if p.computed || p.method || p.kind != PropertyKind::Init {
            return None;
        }
        let PropertyKey::StaticIdentifier(key) = &p.key else {
            return None;
        };
        if key.name == "__proto__" {
            return None;
        }
        let Expression::Identifier(value) = &p.value else {
            return None;
        };
        table.insert(key.name.to_string(), value.name.to_string());
    }
    if table.is_empty() { None } else { Some(table) }
}

#[cfg(test)]
mod tests {
    use super::translate_regex;

    #[test]
    fn regex_translation() {
        assert_eq!(translate_regex("^[A-Za-z]:").unwrap(), "^[A-Za-z]:");
        assert_eq!(translate_regex("a$").unwrap(), "a\\Z");
        assert_eq!(translate_regex("\\d+").unwrap(), "[0-9]+");
        // J89-4a: `\s` is JS's set spelled out; inside a class it stays refused.
        assert_eq!(
            translate_regex("\\s").unwrap(),
            "[\\t\\n\\u000b\\u000c\\r \\u00a0\\u1680\\u2000-\\u200a\\u2028\\u2029\\u202f\\u205f\\u3000\\ufeff]"
        );
        assert!(translate_regex("[\\s]").is_err());
        assert!(translate_regex("(?<n>a)").is_err());
        // J85-R F3: an astral literal is its two UTF-16 code units, in and out of a class.
        assert_eq!(
            translate_regex("^a.b$").unwrap(),
            "^a[^\\n\\r\\u2028\\u2029]b\\Z"
        );
        assert_eq!(translate_regex("\u{1F600}").unwrap(), "\\ud83d\\ude00");
        assert_eq!(translate_regex("[\u{1F600}]").unwrap(), "[\\ud83d\\ude00]");
    }
}
