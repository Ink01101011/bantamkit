# ts2py: the accepted TypeScript subset

`ts2py <input.ts> -o <output.py>` compiles one TypeScript module into one Python module (#314).
`ts2py <a.ts> <b.ts> ... --out-dir <dir> --runtime-module ._ts2py_runtime` compiles several
together, one Python module per input named after its stem (J86, #315; see Modules below).
The parser is `oxc_parser` (exact-pinned in `Cargo.toml`); this crate only lowers its AST.
`RULES.md` is the ledger: every lowering rule, the job that introduced it, and what J86 reused,
extended or added.

This file is the contract. A construct that is not listed below is **refused at compile time**:
one line per offence on stderr, exit status 1, no output written.

```
<path>:<line>:<col>: unsupported <construct>: <snippet>
```

`<path>` is the input path relative to the enclosing git checkout, `<line>` and `<col>` are
1-based (the column counts characters), and `<snippet>` is the first line of the offending
source, cut at 80 characters. A syntax error is reported the same way as `syntax error: <message>`.

## Values

| JS value | Python value |
|---|---|
| `undefined` | `_JS_UNDEFINED`, a falsy singleton distinct from `None` |
| `null` | `None` |
| boolean | `bool` |
| number | `int` or `float` (a Python `bool` is never a number, see `typeof`); see Numbers below |
| string | `str` |
| array | `list` (only a `list`; a tuple is not an array) |
| plain object | `dict` with `str` keys |
| `Map` / `Set` | `_JsMap` / `_JsSet` (runtime support) |
| regex literal | a compiled `re.Pattern`, hoisted to a module constant `_JS_RE_<n>`; with the `g` flag, `_JsGlobalRegExp(<pattern>)` (J86) |
| BigInt (J86) | `_JsBigInt`: exact, `typeof` is `bigint`, never equal to a number (`1n !== 1`, distinct `Map` keys) |
| `-0` (J86) | the float `-0.0` (an `int` has no negative zero) |
| class instance (J86) | an instance of the generated class, a subclass of `_JsObject`; fields are attributes spelled as in JS |
| `Error` and subclasses (J86) | `_JsError` (a Python `Exception`); `TypeError` is `_JsTypeError` (also a Python `TypeError`) |
| a hand-written Python object (J103-U1) | **not a value of the subset.** A hand-written Python object reaches compiled code only as a value of the subset (a `dict`, a `list`, a `str`, a number, a `_JsObject`, a declared adapter class, or an adapter link such as `_DrafterLink`); the shim converts at the crossing (a dataclass to a `dict`, a tuple to a `list`, a Python callable that may raise to a link that turns its `Exception` into a `_JsError`, because a generated `catch` takes only what JS could throw). What slips through is refused: `obj.k` raises `TypeError: ts2py: reading 'k' of a <type> (a Python object that is not a value of the subset) is outside the subset`, and `k in obj` the same family (`ts2py: 'k' in a <type> ...`), where `obj.k` answered `undefined`; `Object.keys`, `Object.hasOwn` and a property read of a Python exception already refused. `obj.k` still answers `undefined` for a number, boolean, BigInt, regex, Map, Set, prototype stand-in and any callable where JS answers `undefined` too. J103-UX (review F4) corrects this line: it said "as JS does" of every key, but JS answers a function's `name` and `length` (and `prototype`, `call`, `apply`, `bind`, `caller`, `arguments`) and a regular expression's `source`, `flags`, `global` (and `ignoreCase`, `multiline`, `sticky`, `unicode`, `unicodeSets`, `dotAll`, `hasIndices`, `lastIndex`), where Python answered `undefined`; those reads now raise `ts2py: reading 'name' of a function is outside the subset` / `ts2py: reading 'source' of a regular expression is outside the subset` (a lowered name and a translated pattern have no faithful reading) |

## Numbers

A JS number is an IEEE-754 double; a Python `int` is exact. The generated code keeps the JS
model without giving up `int`:

- An `int` within +-2^53 is exactly a double, so it stays an `int` and prints as JS prints it
  (`3`, never `3.0`).
- Wherever the lowering does arithmetic or compares numbers (`-`, `+`, unary `-`, `<`, `<=`, `>`,
  `>=`, `===` / `!==`, so also a sort comparator's result), and wherever a number is stringified
  (`JSON.stringify`, template literals, `.join`, a `Map` / `Set` key), an `int` beyond +-2^53 is
  first rounded to the nearest double (ties to even, as `JSON.parse` rounds it; past the double
  range it is +-Infinity) by the runtime helper `_js_num`. The result of `+` / `-` is rounded the
  same way.
- So `9007199254740993 - 9007199254740992` is `0`, `9007199254740992 + 1 === 9007199254740992`,
  and `JSON.stringify(12345678901234567890)` is `12345678901234567000`, as in Node.
- `Number.isInteger` reads its argument as that double too, so an int past the double range (the
  309-digit integer spelling, which `JSON.parse` reads as Infinity) is not an integer, as in JS.
- J86: `*`, `/` and `%` go through `_js_mul` / `_js_div` / `_js_mod`, which compute on the two
  doubles: `/` is IEEE division (`1 / 0` is `Infinity`, `0 / 0` is `NaN`, `1 / -0` is
  `-Infinity`), `%` takes the sign of the dividend (`-7 % 3` is `-1`, `-4 % 2` is `-0`) and is
  `NaN` for a zero divisor or an infinite dividend, `*` keeps the sign of a zero (`0 * -5` is `-0`).
  An integral finite result within 2^53 comes back as an `int` (except `-0`), so it still prints
  as JS prints it. Unary `-` of anything but a non-zero literal is `_js_neg`, so `-x` of `0` is
  `-0`. A result of `*`, `/`, `%` is a known number only when both operands are.
- J86: a BigInt is `_JsBigInt` (literal `5n`, or `BigInt(x)`: an integral number, a boolean, or a
  string in StringToBigInt's grammar, else the RangeError / SyntaxError JS raises). `+`, `-`, `*`,
  `/` (truncating) and `%` (sign of the dividend) on two BigInts are exact; a BigInt divisor of
  `0n` is a RangeError; a BigInt mixed with a number in arithmetic is the TypeError JS raises
  (`Cannot mix BigInt and other types, use explicit conversions`). `<` and friends compare a BigInt
  with a BigInt or a number by exact value. `0n` is falsy. `String(n)` / `n.toString(radix)` print
  it exactly.
- Otherwise a value only read, stored or passed along is not rounded: rounding happens where JS
  would make the difference observable through one of the operations above or a check that
  depends on the double (`Number.isInteger`).

## Strings are compared as UTF-16 code units

A JS string is a sequence of UTF-16 code units; a Python `str` is a sequence of code points. The
two orders agree except where an astral character (U+10000 and up, one surrogate pair in JS)
meets U+E000..U+FFFF: JS puts the astral character first (its lead unit is 0xD800..0xDBFF), Python
last. ts2py lowers every construct that could tell the two apart faithfully rather than refusing
it (J85-R F2, F3):

- `<`, `<=`, `>`, `>=` on anything but two known numbers lower to `_js_lt` / `_js_le` / `_js_gt` /
  `_js_ge`, JS's Abstract Relational Comparison: two strings compare by UTF-16 code unit, so
  `'\uffff' < '😀'` is `false` and `['😀', '\uffff', 'a']` sorted by `(x, y) => x < y ? -1 : ...`
  is `a,😀,\uffff`, as in Node. Any other pair goes through ToPrimitive (an array or object is its
  `String()`) and ToNumber (JS's string-to-number grammar: trimmed JS whitespace, `0x` / `0o` /
  `0b`, `Infinity`, empty is `0`, anything else `NaN`), so `'10' < 9` is `false`, `null < 1` is
  `true`, and a comparison with `NaN` or `undefined` is `false` both ways. Two known numbers (a
  literal, the `.length` of a known string, an arithmetic result) keep the plain Python operator.
- `.length` and `.size` are known numbers only on a receiver known to be a string (a string
  literal, a template, a concatenation of strings; J87: any proven `str`, and `.length` of a proven
  list, Types below). On anything else they are whatever the
  receiver holds: an array's length or a `Map`'s size, but a plain object's own `length` or `size`
  key when it has one, which may be a string or `true`. So they are compared, added and equated
  through the runtime as any unknown value is: `{length: '\uffff'}.length < {length: '😀'}.length`
  is `false` (UTF-16 order), `{length: true}.length === 1` is `false`, and
  `{size: '2'}.size + 1` is `'21'`, as in Node (J85-R2 L1).
- A regex (no flags, or `g`) matches UTF-16 code units: ts2py writes an astral literal in the
  pattern as its two surrogates (in a class, two members), and `re.test` / `re.exec` /
  `s.replace` split each astral character of the subject into its surrogates before matching. So
  `.` and a class like `[^x]` match one code unit, and `/^a.b$/.test('a😀b')` is `false` while
  `/^a..b$/.test('a😀b')` is `true`, as in Node.
- J86: every string POSITION is a UTF-16 code unit. `s[i]` reads one unit (an astral character's
  lead or trail surrogate, as in JS), and `.slice`, `.indexOf`, `.lastIndexOf`, `.padStart`,
  `.padEnd`, `.codePointAt`, `.includes`, `.startsWith` and `.split` count and search in units, so
  a separator or needle that is half of a pair is found inside one, and `''.split` gives units.
  A Python `str` holds the canonical spelling of the JS string (every lead+trail pair joined into
  its astral character, lone surrogates kept); every operation that can make two halves meet
  re-canonicalises (`_js_from_units`), so `'a😀b'.slice(0, 2) + 'a😀b'.slice(2) === 'a😀b'`.
  A literal `+` or template junction where a lead surrogate may meet a trail surrogate (neither
  side a literal whose edge is known) is `_js_cat`; every other junction stays a plain `+`.
  Iteration (`for of`, `[...s]`, array destructuring of a string) is by code point, as JS's string
  iterator is.
- `.sort()` without a comparator already ordered by code unit, and `===` is unaffected (equality
  is the same in both models). What remains is searching for half of a surrogate pair (Known
  limits).

## Accepted constructs

One line per construct: TypeScript, its Python lowering, and the JS semantic that is preserved.

### Module level

| Construct | Lowering | Preserved |
|---|---|---|
| `function f(...) {...}` | `def _f(...):` | non-exported names get a leading `_` |
| `export function f(...)` | `def f(...):`, listed in `__all__` | export set = `__all__` (sorted) |
| `export { a, b }` (J86) | `a`, `b` added to `__all__` | a module-level or imported name, exported as itself (renaming refused) |
| `import { a } from './m.js'` (J86) | `from .m import a` when `m.ts` is compiled in the same run; `from ._ts2py_adapters import a` when `adapters.rs` declares it; else refused, naming the import | Modules below |
| `class C { ... }` / `class E extends Error {}` (J86) | `class C(_JsObject)` / `class E(_JsError)` | Classes below |
| `const f = (...) => ...` (module level) | `def _f(...):` (`return <expr>` for an expression body) | same as a function |
| `const X = <expr>` (module level) | `X = <expr>` | evaluated once, in source order |
| `let X = <expr>` / `export let X = <expr>` (module level, J89-2) | `X = <expr>`, a module global; a module function that assigns it declares `global X` | every function reads it when it runs, as JS reads the live binding; it holds no type facts; a closure may read it but not assign it, it needs an initializer, and another compiled module may not import it (`from .m import X` would copy the binding once: refused as a name the module does not export) |
| `interface`, `type` alias, `import type`, `export type` | erased | type-only |

### Statements (inside a function)

| Construct | Lowering | Preserved |
|---|---|---|
| `const x = e` / `let x = e` / `let x;` | `x = e` / `x = _JS_UNDEFINED` | uninitialised `let` reads as `undefined` |
| `const [a, , b] = e` (J86) | `a, _, b = _js_destructure(e, 3)` | through the iterator: a string gives code points, a short array `undefined`, `null` a TypeError |
| `const { a, b: c } = e` (J86) | `a = _js_get(e, "a")` ... (`e` evaluated once) | a missing key is `undefined`; `null` / `undefined` a TypeError |
| `const f = (...) => ...` inside a function (J86) | a nested `def f(..., *_js_extra)`, with `nonlocal` for every enclosing local it assigns | the closure shares the enclosing bindings, as the arrow does; extra arguments are evaluated then ignored; refused inside a loop (JS binds per iteration) |
| `x = e` (statement) | `x = e` | `x` must be a local (a module-level binding is a const or an import) |
| `a = b = e` (J86) | `a = b = e` | one value, every target bound to it |
| `x += e`, `x -= e`, `x *= e` (J86; `x` a local or `this.x`) | `x = <x + e>` as the binary operator lowers | `x` read before `e` is evaluated |
| `o.k += e`, `o[k] -= e` (J88-2; `o` a local, `k` a local or a literal) | `_js_put(o, "k", <_js_get(o, "k") + e>)` | the property read before `e` is evaluated, then written back; anything else as the object (`o.a.k += 1`) is refused, since it would be evaluated twice |
| `[a, b] = e` (J86) | `a, b = _js_destructure(e, 2)` | as the declaration |
| `o.k = e`, `o[k] = e` (statement) | `_js_put(o, "k", e)` | sets a key on a plain object (`__proto__` is refused at run time: JS would set the prototype); on a class instance (J86) the attribute, a TypeError on a frozen one |
| `xs[i] = e` on an array (J89-2) | `_js_put(xs, i, e)` | an index inside the array, or exactly its length (an append); a write past the end (a hole) or a non-index key on an array is outside the subset at run time |
| `this.x = e` (J86) | `self.x = e` | a declared member; a TypeError once `Object.freeze(this)` ran |
| `if / else if / else` | `if / elif / else` | condition through ToBoolean (below) |
| `while (c)` | `while c:` | condition through ToBoolean |
| `for (;;)` (J86) | `while True:` | |
| `for (let i = a; test; i++) body` (J89-2: `i++`, `++i`, `i--`, `--i`, `i` a local) | as below, the update `i = _js_inc(i)` / `_js_dec(i)` (`_js_num(i + 1)` when `i` is proven a number) | ToNumeric then plus or minus one: a string `"1"` becomes 2, never `"11"`; an update of anything but a local name is refused |
| `for (let i = a; test; i -= 1) body` (J87-3) | `i = a`, `while test:`, the body, then the update as the body's last statement | the init must be a `let` declaration (or absent), the update an assignment (or absent); closures in the body are refused as in any loop |
| the same loop whose body `continue`s it (J89-4a) | `i = a`, `_js_firstN = True`, `while True:`, `if _js_firstN: _js_firstN = False` / `else:` the update, `if not (test): break`, the body | JS's order: a `continue` runs the update, then the test (a Python `continue` reaches the update at the top of the next iteration); the first iteration runs no update |
| `try { ... } finally { ... }`, `try { ... } catch { ... } finally { ... }` (J88-2) | `try:` holding the try (and its catch, as below) / `finally:` the finalizer | Python's `finally` runs where JS's does: a normal end, a `return`, a `break` and a throw; a `return` inside the finalizer replaces the completion in both |
| `try { ... } catch (e?) { ... }` (J87-3) | `_js_caughtN = None` / `try:` / `except Exception as _js_errorN: _js_caughtN = _js_catch(_js_errorN)` / `if _js_caughtN is not None:` the handler | a `catch` sees only what JS could have thrown (`_js_catch`): a JS Error (`_JsError`), an `OSError` an fs adapter raised where Node throws an fs Error, or the runtime's JS-worded `TypeError` (`Cannot read properties of null ...`); a subset refusal (`ts2py: ...`), a `RecursionError` and any other Python exception propagate. The handler runs after the `try` statement, so nothing it raises is chained to what was caught (a JS throw carries no implicit cause). `throw e` is `raise` of the caught object, unchanged; J88-2: `e` may be read as a value (passed on, `e.code`, `typeof e`), and the runtime answers only what JS would read of it: a Python exception's `code` is the errno name of an `OSError` (libuv's spelling) or `undefined`, and any other property of a Python exception (`message`, `errno`, ...) is outside the subset at run time |
| `switch (x) { case a: ... }` (J86) | `x` once into `_js_switchN`, then `if _js_strict_eq(...) / elif / else` | `===` per case, in order; empty cases group (`case a: case b:`); each case group must end in `return` / `throw` or a trailing `break` (dropped); fallthrough, a `break` elsewhere in a case, and a `default` that is not last are refused |
| `throw e` (J86) | `raise e` for `new <class or Error>(...)`, else `raise _js_throw(e)`; J87-3: `throw e` of a `catch` binding is `raise` of what was caught | throwing a value that is not an Error raises a TypeError instead |
| `for (const x of xs)` | `for x in xs:` | iterates a list, a `Map` (as `[key, value]` pairs), a `Set`, a string |
| `for (const [i, x] of xs.entries())` | `for i, x in _js_m_entries(xs):` | pairs are exact, so a plain unpack |
| `for (const [a, b] of xs)` (other iterables) | `for _js_itemN in xs:` + `a = _js_get(_js_itemN, 0)` ... | a short element reads `undefined`, not an unpack error; J89-4a: a hole (`[, b]`) binds nothing |
| `function* g(...) { ... yield v; ... }` (module level, J89-4a) | a Python generator function: `yield v` as a statement, `return;` as `return`; a body with no `yield` ends `yield` (still a generator) | lazy, as a JS generator: the body runs as the consumer pulls. Its call is allowed only as a for-of's iterable or an array spread's argument (in its own module and in any module of the call that imports it), so the object is never held: a JS `break` closes the generator, a Python `break` leaves it open, and no compiled code can iterate it again. A `yield` inside a `try` (JS closes at the `break`, Python at collection, with a GeneratorExit at the `yield`), a `yield` whose value is read, `yield*`, `return v`, a generator method or arrow, and a typed body are refused |
| `break` / `continue` (unlabelled) | `break` / `continue` | |
| `return e` / `return` | `return e` / `return _JS_UNDEFINED` | a bare return yields `undefined`; J86: a body that can run off its end gets a final `return _JS_UNDEFINED` (Python would return `None`, which is `null`) |
| parameter default `p = d` (J86) | `p=_JS_UNDEFINED`, then `if p is _JS_UNDEFINED: p = d` | applied when the argument is missing or `undefined`, evaluated at call time |
| expression statement (a call) | the call | |

### Expressions

| Construct | Lowering | Preserved |
|---|---|---|
| number literal | `int` when integral and below 2^53, else float literal | |
| string literal | double-quoted `str`; lone surrogates as `\udxxx` | |
| template literal `` `a${x}b` `` | `"a" + _js_str(x) + "b"` | substitutions stringify as JS `String()`: `3.0` is `3`, `1e21` is `1e+21`, `null` is `null` |
| `true` / `false` / `null` / `undefined` | `True` / `False` / `None` / `_JS_UNDEFINED` | |
| `[a, ...b]` | `[a, *b]` | spread of any iterable above |
| `{ k: v, s }` (static keys, shorthand) | `{"k": v, "s": s}` | insertion order |
| `{ ...x, k: v }` (J86) | `{**_js_spread(x), "k": v}` | x's own enumerable properties; `null`, `undefined` and primitives add none; a later key keeps the first one's position |
| BigInt literal `5n` (J86) | `_JsBigInt(5)` | Numbers above |
| `Infinity`, `NaN` (J86) | `_JS_INFINITY`, `_JS_NAN` | |
| `Number.MAX_SAFE_INTEGER` (J87-3) | `9007199254740991` | a known number |
| `a ** b` (J87-3), both non-negative integer literals | the exact power, folded (`2 ** 53` is `9007199254740992`) | only when the result is an integer of at most 2^53; any other `**` is refused (V8's `**` and CPython's `pow` part in the last bit for some operands, and a negative base or a fraction has JS-only rules) |
| `o?.k`, `o?.[k]` (J87-3) | `_js_opt_get(o, k)` | `undefined` when `o` is `null` / `undefined`, else the read `_js_get` makes; one optional member read only: an optional call, a link after it (`o?.k.j`) and two optional links are refused |
| `process.env[k]`, `process.env.K` (J87-3, a read) | `process_env(k)` from the adapter module | the process environment; `undefined` when unset (`adapters.rs`) |
| `this` (J86, in a class) | `self` | refused outside a class body |
| `this.x`, `this.m(...)` (J86) | `self.x`, `self.m(...)` | refused unless the class (or Error) declares the member; J88-2: `this.f(...)` of a FIELD holding a function (a clock the constructor was given) calls it without `this` (a field value ts2py compiles never reads `this`) |
| `C.m(...)` (J88-2) | `C.m(...)`, a `@staticmethod` the class declares | a static method's body has no `this` |
| `x.constructor` (J88-2, read for its `name`) | `_js_constructor_of(x)`, an object whose `name` is the JS constructor's name (`Object`, `Array`, a compiled class's, `TypeError`), or a Python exception's class name | the function itself is never handed out |
| `process.pid`, `process.env` as a value (J88-2) | `process_pid()`, `process_env_all()` (a snapshot of the environment, only ever read) | each runtime its own process |
| `a << b` (J88-2) | folded for two small non-negative integer literals (`1 << 20` is `1048576`), else `_js_shl(a, b)` | ToInt32 of the left, the count mod 32, the result wrapped to Int32 |
| `a >> b` (J89-4a) | `_js_sar(a, b)` | ToInt32 of the left, the count's low five bits, the sign-propagating shift (Python's `>>` of an Int32 int); a BigInt operand is outside the subset at run time |
| `a & b`, `a \| b`, `a ^ b`, `~a`, `a >>> b` (J103-U6, B4) | folded for two whole literals in Int32 range (`&`, `\|`, `^`), else `_js_band` / `_js_bor` / `_js_bxor` / `_js_bnot` / `_js_ushr` | ToInt32 of each operand (ToNumber first: a string, `null`, `undefined`, a bool, an array), the answer an int in Int32 range; `>>>` ToUint32 of the left and the count's low five bits, an int in [0, 2**32). A BigInt operand at run time is outside the subset |
| the same five, and `<<` / `>>`, with an operand PROVEN a BigInt (J103-U6, B4: a BigInt literal, `BigInt(x)`, a BigInt operator's answer; J103-UX2: the negation of one, so `x ^ -1n` takes this helper) | `_js_big_and` / `_js_big_or` / `_js_big_xor` / `_js_big_not` / `_js_big_shl` / `_js_big_sar` / `_js_big_ushr` | two BigInts exactly (Python's unbounded two's complement ints, `>>` flooring); a BigInt and anything else throw JS's TypeError (`Cannot mix BigInt and other types, use explicit conversions`), `>>>` always throws (`BigInts have no unsigned right shift, use >> instead`); a left shift whose answer has more than 2**30 bits of magnitude throws V8's RangeError (`Maximum BigInt size exceeded`: `BigInt::kMaxLengthBits`, J103-UX2; it was refused past 2**20 bits). An operand not proven a BigInt (a parameter typed `bigint`) takes the number helper, which refuses a BigInt at run time |
| `new Date().toISOString()` (J89-4a) | `_js_date_to_iso(_js_now())` | `new Date(Date.now())`'s spelling, as `new Date(ms).toISOString()` (J88-2) |
| `new C(...)` (J86) | `C(...)` for a compiled class; `_JsError(...)` / `_JsTypeError(...)` / `_JsRangeError(...)` (J88-2) for `Error` / `TypeError` / `RangeError`; an adapter class (`new TextDecoder(...)`, `new Date()`) from the adapter module | extra arguments ignored, as JS ignores them |
| `new RegExp(`...${n}...`)` (J86) | `_js_regexp_dynamic("<pattern>", n, ...)` | the template is checked against the whitelist grammar at compile time with each substitution as a whole `{n}` repeat count, and `n` must be an integer in 0..65535 at run time; a substitution anywhere else is refused |
| `x instanceof C` (J86) | `isinstance(x, C)` | `C` a compiled class or `Error` / `TypeError`; a primitive is never an instance |
| `k in o` (J86) | `_js_in(k, o)` | own keys, plus the names `Object.prototype` gives a plain object or instance (`'toString' in {}` is true); an array index; a TypeError on a primitive |
| `Object.prototype` (J86) | `_JS_OBJECT_PROTOTYPE` | compared by identity with `Object.getPrototypeOf` |
| `o.k`, `o[k]` | `_js_get(o, "k")`, `_js_get(o, k)` | missing key / out-of-range index reads `undefined`; reading a property of `null`/`undefined` raises `TypeError` |
| `x.length` | `_js_len(x)` | string length in UTF-16 code units, array length, else the receiver's own `length` value; a known number only when `x` is a known string |
| `x.size` | `_js_size(x)` | `Map` / `Set` size, else the receiver's own `size` value; never a known number |
| `typeof x` | `_js_typeof(x)` | `typeof true === 'boolean'`, never `'number'`; `typeof null === 'object'` |
| `a === b` / `a !== b` | `_js_strict_eq(a, b)`; `a is None` / `a is _JS_UNDEFINED` against a `null`/`undefined` literal; plain `==` when one side is a string or both are known numbers | `true !== 1`; numbers by value as doubles, objects by identity; `null !== undefined` |
| `x == null` / `x != null` (either side `null` or `undefined`) | `_js_is_nullish(x)` / `not _js_is_nullish(x)` | a missing key (`undefined`) and `None` alike |
| `a ?? b` | `_js_coalesce(a, lambda: b)`, or `_js_coalesce_value(a, b)` when `b` is side-effect free | `b` only when `a` is `null`/`undefined`; `0`, `""`, `false` kept |
| `a \|\| b`, `a && b` | `a or b` / `a and b` when both are known booleans; else `_js_or` / `_js_and` (lazy like `??`) | JS truthiness, and the operand value (not a bool) is returned |
| `!x` | `not x` (known boolean) or `not _js_truthy(x)` | ToBoolean: `[]` and `{}` are truthy, `0`/`NaN`/`""` falsy |
| `c ? a : b` | `a if c else b` | condition through ToBoolean |
| `a < b`, `<=`, `>`, `>=` | two known numbers: same operator, each operand through `_js_num` unless it is a literal, a known string's length or already rounded; anything else: `_js_lt` / `_js_le` / `_js_gt` / `_js_ge` | numbers as doubles (Numbers above); strings by UTF-16 code unit; mixed operands through ToPrimitive and ToNumber (Strings above) |
| `a - b`, unary `-a` | `_js_num(_js_num(a) - _js_num(b))`; `-<non-zero literal>`, else `_js_neg(a)` (J86) | numbers as doubles; `-0`; BigInts exactly (Numbers above) |
| `a * b`, `a / b`, `a % b` (J86) | `_js_mul(a, b)`, `_js_div(a, b)`, `_js_mod(a, b)` | Numbers above |
| `a + b` | `_js_num(...)` of `a + b` when both are known numbers, `a + b` when both known strings (`_js_cat(a, b)` when neither edge is a known-safe literal, J86), else `_js_add(a, b)` | string concatenation via `String()` when either side is a string (two surrogate halves meeting form one character); numbers as doubles; two BigInts exactly |
| `f(args)` (a module function or a local) | `f(args)` | |
| `new Map(entries?)`, `new Set(items?)` | `_JsMap(...)`, `_JsSet(...)` | insertion order; SameValueZero keys, so `true` and `1` are different keys and `1.0` and `1` the same; a `-0` key or item is stored as `0`, as JS stores `+0` (J90-RF2) |
| `/pattern/` (no flags, or `g`, J86) | `_JS_RE_<n> = re.compile(<translated>, re.ASCII)`; with `g`, wrapped in `_JsGlobalRegExp` (only `.replace` accepts it: `.test` / `.exec` on a `g` regex read `lastIndex`, which is not modelled, and raise) | `\d`, `\w`, `\b` are ASCII; `$` is end of input (`\Z`); `.` excludes `\n`, `\r`, U+2028, U+2029; an astral literal is written as its two surrogates (Strings above). The pattern is parsed against a whitelist grammar, so every accepted pattern is valid JS and compiles under `re`; anything else is refused at compile time with its reason, never an `re.error` at import (Refused below). J86 adds `\xHH` and `\uHHHH` (one code unit each, in and out of a class) and a lookbehind `(?<=...)` / `(?<!...)` holding only single-unit atoms, so its width is fixed (as `re` requires) and reading it backwards (JS) or forwards (`re`) is the same |
| an arrow used as a value (J88-2): passed to a function or method (`exclusive(p, (held) => {...})`), a block-bodied callback, or bound by `let` | a nested `def _js_fnN(p=_JS_UNDEFINED, ..., *_)` emitted just before the statement, closing over the enclosing locals (`nonlocal` for each it assigns) | a JS function called with fewer arguments sees `undefined`, with more ignores them; refused inside a loop (as any closure) and inside a callback lambda (the `def` could not see the lambda's parameters) |
| a module function named as a callback (J88-2, `rows.map(dumpsLine)`) | `lambda _js_a0=_JS_UNDEFINED, ..., *_: f(_js_a0, ...)` with as many arguments as `f` declares | JS binds the first N of `(item, index, array)` to a function of N parameters |
| `(params) => expr` **as a callback argument** of the methods below | `lambda params, *_: expr` | JS passes `(item, index, array)`; extra arguments are absorbed. J86: a parameter may be an array pattern of names, `([k]) => e` is `lambda _js_argN, *_: (lambda k: e)(*_js_destructure(_js_argN, 1))` |
| `as T`, `x!`, `satisfies T`, `<T>x`, `f<T>(...)`, generics, `readonly`, parameter and return annotations, `p?:` | erased (`p?:` becomes `p=_JS_UNDEFINED`); J87: a parameter annotation may give its function a typed body behind a guard (Types below) | a missing optional argument is `undefined` |

### Builtins

| Call | Lowering | Preserved |
|---|---|---|
| `Array.isArray(x)` | `_js_is_array(x)` | a `list` only |
| `Number.isNaN(x)` (J86) | `_js_number_is_nan(x)` | a number that is NaN; no coercion |
| `Number(x)`, `String(x)`, `BigInt(x)`, `parseInt(s, radix?)` (J86) | `_js_number`, `_js_str`, `_js_bigint`, `_js_parse_int` | ToNumeric / `String()` / StringToBigInt / parseInt's prefix grammar (JS whitespace, sign, `0x`); a parseInt past 2^53 in a radix V8 rounds approximately is outside the subset |
| `Math.floor`, `Math.abs`, `Math.max(...)`, `Math.min(...)` (J86) | `_js_floor`, `_js_abs`, `_js_max`, `_js_min` | NaN, the infinities and `-0` kept; any NaN argument makes max/min NaN; +0 beats -0 for max; no argument is -Infinity / Infinity; J87-3: a spread argument (`Math.min(...xs)`) only of a value proven a list |
| `Math.trunc(x)`, `Number.isFinite(x)` (J87-3) | `_js_trunc`, `_js_number_is_finite` | ToNumber then toward zero, NaN / the infinities / the sign of a zero kept (`Math.trunc(-0.5)` is `-0`); a number that is not NaN or an infinity, no coercion |
| `JSON.parse(text)` (J87-3, one argument) | `_js_json_parse` | the JSON grammar exactly (CPython's strict decoder, the bare `NaN` / `Infinity` it accepts refused); numbers as JS numbers (`3000000.0` is the int `3000000`, a long integer rounds to the double, past the range is Infinity); a repeated key keeps its first position and its last value; `__proto__` an ordinary own key; a malformed text is a SyntaxError whose `message` is outside the subset (V8's wording is not reproduced) and whose Python text is CPython's decoder message; J88-2: a text nested past CPython's recursion limit is read by an iterative parser over the same grammar (`_js_json_parse_deep`, strings by `json.decoder.scanstring`), as V8 reads any depth |
| `Object.keys(o)`, `Object.entries(o)` (J86) | `_js_object_keys`, `_js_object_entries` | own enumerable keys in JS order (array indices ascending first); an instance's fields in definition order |
| `Object.hasOwn(o, k)`, `Object.fromEntries(entries)` (J87-3F) | `_js_object_has_own`, `_js_object_from_entries` | an OWN property only, never what `Object.prototype` gives (`__proto__` is own when the object holds it; an array or a string owns its indices in range and `length`; a number, boolean or BigInt owns nothing; `null` / `undefined` throw TypeError); `fromEntries` of an array of `[key, value]` arrays, each key an own data property (CreateDataProperty, so `__proto__` is a key), a repeated key keeping its first position and its last value, a missing value `undefined`; any other receiver, iterable, entry or a non-primitive key is outside the subset J103-UX2 (row c): `Object.hasOwn(x, 'k')`, `x` a name and `'k'` a string literal, is `("k" in x if type(x) is dict else _js_object_has_own(x, "k"))`, the helper's own answer for a plain object, without the call |
| `Object.freeze(this)` (J86) | `_js_freeze(self)` | later writes raise JS's TypeError; freezing a plain object or array is outside the subset |
| `Object.getPrototypeOf(o)` (J86) | `_js_get_prototype_of(o)` | `Object.prototype` for a plain object, the class for an instance, a distinct stand-in for anything else |
| `String.fromCodePoint(...cps)` (J86) | `_js_from_code_point` | each an integer in 0..0x10FFFF, else RangeError; two halves passed separately form one character |
| `s.codePointAt(i)` (J86) | `_js_m_codePointAt` | UTF-16 position; a lead surrogate followed by a trail gives the astral code point, otherwise the unit; out of range is `undefined` |
| `s.indexOf(x, from?)`, `s.lastIndexOf(x, from?)` (J86) | `_js_m_indexOf`, `_js_m_lastIndexOf` | UTF-16 positions, `from` clamped as JS clamps it (a NaN `from` of lastIndexOf is +Infinity); strings only |
| `s.padStart(n, f?)`, `s.padEnd(n, f?)`, `s.repeat(n)` (J86) | `_js_m_padStart`, `_js_m_padEnd`, `_js_m_repeat` | length in UTF-16 units; the filler cut to fit; a negative or infinite count is RangeError |
| `s.toLowerCase()`, `s.toUpperCase()` (J86) | `_js_m_toLowerCase`, `_js_m_toUpperCase` | ASCII exactly; a non-ASCII string raises (CPython and V8 follow different Unicode versions); J88-2: `toLowerCase` of a non-ASCII string is `str.lower()` unless it holds one of the 55 code points whose mapping the two tables differ on, or U+03A3 (final sigma is contextual), which raise; J89-7: the 55 are mapped to Node 26.13's answer before `str.lower()`, and a U+03A3 raises only when its Final_Sigma walk (over CPython's Case_Ignorable) reaches a code point CPython has as `Cn`, or U+0295 / U+1171E, the only places the two tables classify a sigma context apart; J89-7b: nothing raises: a U+03A3 is lowered by the Final_Sigma walk itself, over Node's Case_Ignorable / Cased for the 307 code points CPython 3.11's table classifies apart (fewer on later versions) and CPython's own elsewhere, and the 55 are translated only when a precompiled class finds one |
| `s.startsWith(p, i)`, `s.endsWith(p, e)` (J103-U6, B1a) | `_js_m_startsWith`, `_js_m_endsWith` | the position (end) ToIntegerOrInfinity (a BigInt throws JS's TypeError), clamped to [0, length] in UTF-16 units, the needle compared by unit from there (to there) |
| `Array.from(items, mapFn?)` (J103-UX2, audit B2e) | `_js_array_from` | an array, a string (by code point), a `Set` or a `Map` iterated as for-of iterates it; a plain object as an array-like (ToLength of `length`, each index key, a missing one `undefined`; past 2**32 - 1 V8's RangeError `Invalid array length`); a number, boolean or BigInt `[]`; `mapFn` is a callback as `.map`'s is (J103-UX3, review 2 M3): an inline arrow, or a module function by name called with as many of `(value, index)` as it declares, so a one-parameter function is called with one argument, as JS binds them; any other value there (a parameter, a local, a number) is refused at compile time (`callback that is not an inline arrow function`); `null` / `undefined` items throw JS's TypeError (`... is not iterable ...`); any other value is outside the subset. A `Set` or `Map` the mapFn adds to is not visited for the added members (the for-of limit, Known limits). `Uint8Array.from` / `Uint16Array.from` stay refused: a list is not a typed array as a value. The mapFn arrow is a hoisted function, so at module top level it is refused as every arrow value there |
| `String.fromCharCode(...codes)` (J103-U6, B2a) | `_js_from_char_code` | ToUint16 of each (ToNumber; NaN and the infinities 0, a fraction truncated, modulo 2**16), one UTF-16 unit each: a lone surrogate stays one, a lead then a trail form one astral character; a BigInt throws JS's TypeError |
| `Number.isSafeInteger(x)`, `Object.is(a, b)` (J103-U6, B2b) | `_js_number_is_safe_integer`, `_js_object_is` | a number (never a bool or BigInt) that is an integer of magnitude at most 2**53 - 1; SameValue: `===` except that NaN is itself and -0 is not 0 |
| `Number.parseInt(s, radix?)` (J103-U6, B2c) | `_js_parse_int` | the global `parseInt` (the same function in JS); the radix ToInt32 (NaN 0, `16.9` 16, `2**32 + 16` 16) |
| `Math.fround(x)` (J103-U6, B2d) | `_js_fround` | the nearest float32 (ties to even, subnormals kept), as a double; past the float32 range an infinity; NaN and -0 kept |
| `a.unshift(...xs)` (J103-U6, B3) | `_js_m_unshift` | an array: the items in front, in order; the new length |
| `m.clear()` (J103-U6, B3) | `_js_m_clear` | a `Map` or `Set` emptied in place (a loop over it ends); `undefined` |
| `s.matchAll(re)` (J103-U6, B3: a `g` regex literal, only as a for-of's iterable or an array spread) | `_js_m_matchAll` | every match array (`exec`'s, `index` and `input` included) over UTF-16 units, the next search from the end of the last, one unit further after an empty match (`AdvanceStringIndex`: not `finditer`, which takes a longer match at an empty one's position); a regex without `g` throws JS's TypeError |
| `s.replaceAll(a, b)` (J103-U6, B3: two strings) | `_js_m_replaceAll` | every occurrence of `a`'s UTF-16 units, left to right, never overlapping (an empty `a` is every position, both ends); a regex `a`, a `b` that is not a string or holds `$`, are outside the subset at run time |
| `x.toExponential()` (J103-U6, B3: no digits argument) | `_js_m_toExponential` | the shortest digits that read back as `x` (those `repr` and `String(x)` write) as `d.ddde+N`; `-0` is `0e+0` |
| `s.trim()`, `s.endsWith(x)` (J88-2) | `_js_m_trim`, `_js_m_endsWith` | JS's WhiteSpace and LineTerminator (U+FEFF trimmed, U+001C-U+001F and U+0085 not: not `str.strip()`); by UTF-16 unit |
| `m.values()` (J88-2) | `_js_m_values` | a Map's values, a Set's items or an array's elements, as a fresh list (only spread or iterated at once) |
| `m.keys()` (J89-4a) | `_js_m_keys` | a Map's keys, a Set's items or an array's indexes, as a fresh list (the same snapshot as `values`) |
| `a.forEach(cb)` (J89-4a) | `_js_m_forEach` | an array: `cb(item, index, a)` for each index below the length read at the start that is still present when reached (a pushed element is not visited, a popped one is skipped); answers `undefined`; a `thisArg` is refused (arity) and a Map's or Set's `forEach` raises at run time |
| `a.copyWithin(t, s, e?)` (J89-4a) | `_js_m_copyWithin` | an array: each bound ToIntegerOrInfinity, a negative one from the end, clamped; the count the smaller of the source's and the target's room; an overlap copied as through a temporary; answers the array |
| `a.splice(i, n, ...xs)` (J89-4a) | `_js_m_splice(a, i, n, *xs)` | a spread argument proven a list (a string, a Map or anything unproven is refused) |
| `new Date(ms).toISOString()` (J88-2) | `_js_date_to_iso(ms)` | TimeClip then toward zero; `+YYYYYY` / `-YYYYYY` outside years 0-9999; a value past 8.64e15 or not finite is the RangeError `Invalid time value`; a string is outside the subset |
| `Date.now()` (J88-2) | `_js_now()` | whole milliseconds, `time.time_ns() // 1_000_000` |
| `Object.assign(target, ...sources)` (J88-2) | `_js_object_assign` | each source's own enumerable keys [[Set]] on a plain object or an instance (an Error given a `code`); a source that is not a plain object is outside the subset |
| `Atomics.wait(new Int32Array(new SharedArrayBuffer(4)), 0, 0, ms)` (J88-2) | `_js_sleep_ms(ms)` | the one spelling of a synchronous sleep (nothing can notify a fresh buffer); a wait that never ends is outside the subset; any other `Atomics.wait` is refused |
| Buffers (J88-2) | `bytes` / `bytearray` (`Buffer.alloc`) / `memoryview` (`subarray`, sharing the bytes as Node's does) | `buf.length`, `buf[i]` (`undefined` out of range), `buf.toString('utf8' / 'hex')`; `Buffer.from(s, 'utf8')`, `Buffer.concat`, `Buffer.alloc` through the adapter seam |
| `s.charCodeAt(i)` (J89-2) | `_js_m_charCodeAt` | the UTF-16 code unit at `i` (half of an astral pair), NaN outside the string; `i` ToIntegerOrInfinity (missing or NaN is 0) |
| `s.match(re)` (J89-2, a regex literal) | `_js_m_match` | with `g`: every match's text over UTF-16 code units, each search from the end of the last and one unit further after an empty match (`_js_global_matches`, `lastIndex`'s steps; J103-UX2: it was `finditer`, which takes a longer match at an empty one's position: `'a'.match(/\|a/g)` is `["", ""]`, not three), `null` when none; without `g`: what `re.exec(s)` answers. `s.replace(re, str)` with a `g` regex takes the same matches (J103-UX2: it was `sub`'s) |
| `x.toFixed(f)` (J89-2) | `_js_m_toFixed` | Number.prototype.toFixed: the integer nearest `x * 10**f` on x's EXACT binary value, the larger on a tie (so a tie rounds away from zero: `(0.0009765625).toFixed(9)` is `0.000976563`, where Python's `format` rounds half to even); `-0` is `0`; NaN, the infinities and `|x| >= 1e21` are the number's `String()`; `f` outside 0..100 is RangeError; a receiver that is not a number is TypeError |
| `buf.indexOf(byte, offset?)` (J89-2, a Buffer, `byte` a number) | `_js_m_indexOf` | `byte >>> 0` truncated to eight bits; the offset ToNumber (NaN or missing is 0), negative from the end, truncated toward zero |
| `k in m` (J89-2, `m` a Map or Set) | `_js_in` | false for every key but what `Map.prototype` / `Set.prototype` / `Object.prototype` hold (`'get' in m`, `'size' in m`), as JS's prototype chain answers |
| `s.replace(p, r)` (J86) | `_js_m_replace` | a string `p` replaces its first occurrence, a regex its first match, a `g` regex every match (empty matches as JS steps over them); `r` must be a string without `$` (JS's substitution patterns are outside the subset) |
| `re.exec(s)` (J86) | `_js_m_exec` | `null` on no match; else an array of the match and groups (`undefined` for a group that did not take part) with `index` and `input` |
| `x.toString(radix?)` (J86; J103-U6, B1c: V8's RangeError sentence `toString() radix argument must be between 2 and 36`; J103-UX2: a fraction, and an integer past 2**53, in a radix other than 10 are V8's `DoubleToRadixCString` digits, `_js_double_to_radix`: they were refused) | `_js_m_toString` | an instance's own `toString`; `Error.prototype.toString` (`name: message`); a number (an integer up to 2**53 exactly, anything else as V8 writes it: zeros for the digits past 2**53, fraction digits while they tell the double apart, rounded half to even) or BigInt in radix 2..36 |
| `a.reverse()`, `a.pop()`, `a.filter(cb)` (J86) | `_js_m_reverse`, `_js_m_pop`, `_js_m_filter` | in place / `undefined` when empty / callback through ToBoolean |
| `a.splice(start, count?, ...items)`, `a.reduce(cb, init?)` (J87-3) | `_js_m_splice`, `_js_m_reduce` | in place, the removed elements returned, `start` / `count` clamped as JS clamps them; left to right over the length read at the start, JS's TypeError for an empty array with no initial value |
| `x.m(...)` for a method a compiled class declares (J86) | `_js_invoke(x, "m", ...)`; when a builtin above has the same name, `_js_dispatch(x, "m", _js_m_m, ...)` | the receiver decides, as JS's prototype lookup does: an instance runs its own method, anything else the builtin |
| `Number.isInteger(x)` | `_js_number_is_integer(x)` | `3.0` is an integer; `True` is not (not a number); an int past the double range is not (it is Infinity in JS) |
| `JSON.stringify(x, replacer, space)` (J88-2) | `_js_json_stringify_with(x, replacer, space)` | SerializeJSONProperty in ECMA-262 order: a function replacer called `(key, value)` on every value, the root under `""`, before the type is read; `space` a count (at most 10) or a string (its first 10 units); `"key": value` and one value per line when indented, `[]` / `{}` when empty; a cycle is JS's TypeError; an array-of-keys replacer and nesting past the recursion limit are outside the subset |
| `JSON.stringify(x)` (one argument) | `_js_json_stringify(x)` | byte for byte: compact, non-ASCII unescaped, lone surrogates and control characters `\u00xx`, integral floats as `3`, `1e21` as `1e+21`, an int beyond 2^53 as the double it rounds to, non-finite as `null`, `undefined` members skipped (`null` in arrays), object keys in JS own-property order (array-index keys ascending first, then insertion order) |
| `m.has(k)`, `m.get(k)`, `m.set(k, v)` | `_js_m_has` / `_js_m_get` / `_js_m_set` | `Map`; `get` of a missing key is `undefined`; `set` keeps the original position |
| `buf.equals(other)` (J90-3) | `_js_m_equals` | two Buffers (`bytes`, `bytearray`, a `memoryview`): whether they hold the same bytes; a second argument that is not one is outside the subset; `equals` joins `JS_METHOD_NAMES` (read as a value it is refused) |
| `buf.toString('base64')` (J90-3) | `_js_buffer_to_string` | RFC 4648 with `=` padding, Node's `base64` encoder; `utf8`, `latin1` and `hex` as before |
| `m.delete(k)` (J90-2) | `_js_m_delete` | a `Map` or a `Set`: whether the key was there; a later `set` of it appends at the end; anything else raises at run time (`.delete() on <type> is outside the subset`). An iteration of the same Map or Set skips an entry deleted before it is reached (Known limits) |
| `s.has(x)`, `s.add(x)` | `_js_m_has` / `_js_m_add` | `Set` |
| `a.every(cb)`, `a.some(cb)` | `_js_m_every` / `_js_m_some` | callback result through ToBoolean |
| `a.find(cb)` | `_js_m_find` | no match is `undefined`, never `None` |
| `a.map(cb)` | `_js_m_map` | |
| `a.push(...xs)` | `_js_m_push` | returns the new length; J86: a spread argument (`a.push(...b)`) iterates `b` |
| `a.slice(start?, end?)` | `_js_m_slice` | negative and out-of-range bounds clamp as in JS; J86: on a string, by UTF-16 unit |
| `a.join(sep?)` | `_js_m_join` | default `,`; `null`/`undefined` elements join as empty; J86: two surrogate halves that meet form one character |
| `a.sort(cmp?)` | `_js_m_sort` | in place, returns the array, **stable**; with a comparator, the comparator's sign orders (NaN is 0); without one, by `String()` in UTF-16 code-unit order; `undefined` last; J87-3: the comparator may be an adapter function named directly (`names.sort(cmpCodepoint)`), which `_js_m_sort` calls with the two values JS passes |
| `a.entries()` | `_js_m_entries` | `[index, item]` pairs (a `Map` gives `[key, value]`) |
| `s.includes(x)`, `a.includes(x)` | `_js_m_includes` | substring (J86: by UTF-16 unit); array membership by SameValueZero |
| `s.startsWith(p)` | `_js_m_startsWith` | J86: by UTF-16 unit |
| `s.split(sep)` (string separator) | `_js_m_split` | J86: by UTF-16 unit, so `""` splits into code units |
| `s.split(re)` (a regex, J89-5c) | `_js_m_split` -> `_js_split_regex` | ECMA-262's `RegExp.prototype[@@split]` with no limit, over UTF-16 code units: the splitter tried at each position from the end of the last piece; an empty match where the last piece ended moves on one unit, a match starting at the end is never taken; each capture group joins the result after its piece (`undefined` when it took no part); `''` is `[]` when the splitter matches it, else `['']`; a `g` flag changes nothing. A limit (a second argument) is refused at compile time |
| `re.test(s)` | `_js_m_test` | `re.search` on `String(s)` with each astral character split into its surrogates, so the pattern sees UTF-16 code units |

A method above called on a receiver of the wrong runtime type raises
`TypeError("ts2py: .<method>() on <type> is outside the subset")` instead of guessing.

## Types: proven facts and the fast paths they take (J87, #316)

ts2py uses the types the TypeScript declares only where the compiler can PROVE what the Python
value is, and lowers a construct to cheaper exact Python only under that proof; anywhere the proof
fails, the J85/J86 lowering above (the JS-semantics helper) is what runs. Every fast path below is
pinned twice in `tests/types.rs` (taken where proven, not taken where the proof fails), and the
probe runs under Python against Node's output for the same source.

**Mechanism.** oxc (exact-pinned) parses and gives the AST; it has no type checker, and its
semantic crate would only give scopes and symbols, which `src/lower.rs` already computes. `tsc`'s
checker would give declared types, but they are not proofs of a Python value (`any`, `as`, `!`,
`JSON.parse`, bivariant parameters, adapters) and would put Node into every compile. So ts2py
infers locally (`src/types.rs`): facts come from what the compiler itself controls, and are found
by a **greatest fixpoint** over the module. `lib.rs` lowers the module, collects what each round
observed (every binding's value, every function's returns, every call site, every use of a frozen
constant), and lowers again under those facts until a round observes exactly what it assumed.
The first round assumes everything ("optimistic"); every later round can only take a fact away or
add a guarded entry or an escape, so it ends (it is refused after 64 rounds). At the fixpoint every
fact was re-proved by every assignment, return and call site of the final lowering. An optimistic
fact still standing there belongs to a value no code ever produces (a function that never
returns), so nothing reads it.

**What is a fact.** A fact is a property of the Python value:

| Fact | The value | Proved by |
|---|---|---|
| `str` | `type(v) is str` | a string literal or template; `+` of two strings; `typeof`; a method whose result is always a string (`join`, `slice` of a string, ...); a `string` parameter in a typed body; a narrowing |
| `num` | a plain `int` within +-2^53, or a `float` (what `_js_num` leaves unchanged) | a number literal; `+ - * / %` of two numbers (rounded by `_js_num`); `.length` of a proven string or list; `indexOf`; `Math.*`; a `number` parameter in a typed body |
| `f64` (J89-3) | `type(v) is float` (so also `num`) | a literal Python spells as a float (`0.75`, `1e+21`, `-0.0`); a Float64Array element read in a proven loop copy; `+ - * /` of two proven numbers one of which is a float |
| `bool` | `type(v) is bool` | a comparison, `!`, a method or builtin that always returns a boolean; a `boolean` parameter in a typed body |
| `list` | a Python `list` | an array literal; `split`, `map`, `filter`, `sort`, `reverse`, `entries`; an array or tuple parameter in a typed body |
| `regex` | a compiled `re.Pattern` without `g` | a regex literal |
| `map` (J91-1) | `type(v) is _JsMap` | `new Map(...)` of the builtin; `new Map(Object.entries(x))` |
| `int` (J91-1) | `type(v) is int` within +-2^53 (so also `num`) | a whole literal below 2^53 and its negation; `+` / `-` of two indices; a counted loop's update |
| `idx` (J91-1) | `type(v) is int` in `[0, 2^52]` (so also `int`) | a whole literal in that range; `.length` of a proven list or string (no one object holds 2^52 items or UTF-16 units); a proven list's `push`; a counted loop's variable in its body (RULES.md, *J91-1 rules*) |
| `match` | `None` or a match array (element 0 the matched `str`) | `.exec` |
| tuple | a FRESH array of exactly n items with these facts | an array literal; a function every return of which is one; a `const` whose every read is a literal index or a nullish or truthiness test (so nothing else can hold, and mutate, it) |
| elements | what every element (or property value) is | a non-exported module `const` bound to an array or object literal whose every use is a destructuring `for-of` (arrays) or a member read (objects): a **frozen** constant; any other use escapes it |
| "X or undefined" | X whenever not nullish | an index into a proven string (`str` or `undefined`); a property of a frozen object |
| `big` (J103-U2) | `type(v) is _JsBigInt` (so also `bigint`) | a BigInt literal; `BigInt(x)` of a proven number (`_js_bigint` answers a fresh `_JsBigInt` or raises); `+` of two `bigint` values (`_js_add` answers a fresh one) |
| `bigint` (J103-U2) | `isinstance(v, _JsBigInt)` (a subclass too) | `typeof x === 'bigint'` (a narrowing); `big` |
| `dict` (J103-U3) | `type(v) is dict` (a plain object; not a subclass, a mapping or a `_JsMap`) | an object literal; a function or hoisted callback every return of which is one; `.map` with such a callback; `type(x) is dict` in the split below; a `const y = x` of a proven `x` |
| `finite` (J103-U3) | a number `Number.isFinite` is true of (with the number facts it is met with) | `Number.isFinite(x)` true (a narrowing) |

A binding (a `const`, `let`, parameter, loop or destructured name) holds the meet of every value
any assignment gives it, met over the whole function (flow-insensitive), and keeps only the flags:
an array it holds may be mutated later, so no tuple or element fact survives a binding (except the
two `const` cases above). **Narrowing** is the one flow-sensitive rule, and only on a `const`
(local or module, never reassigned): after `if (<test>) <exits>` for the rest of the block, inside
`if (<test>)` for the consequent and in a plain `else`, a test that rules out `null` and
`undefined` (`x === undefined` when `x` is never `null`, `x == null`, `!x`, `x`), that compares
`x === '<string literal>'`, or `typeof x === 'string'` / `'boolean'` / `'bigint'` (and `&&` / `||`
of such tests) narrows `x` to what it is there; J103-U2: also inside the consequent of an `else if`,
by that test. A number literal does not narrow: `===` compares numbers as doubles, so an int past
2^53 can equal one.

**`typeof x === 'number'` splits (J103-U2).** The test proves no fact (`_js_is_number` also admits
an int past 2^53 and int and float subclasses), so the code it guards is lowered three times, `x` a
local binding nothing assigns:

```python
if type(x) is int and -9007199254740992 <= x <= 9007199254740992:   # x: int (a safe int)
    <N>
elif type(x) is float:                                              # x: f64
    <N>
elif _js_is_number(x):                                              # as before
    <N>
else:
    <the other branch>
```

`N` is the consequent of `if (typeof x === 'number')`, the `else` of `if (typeof x !== 'number')`,
or the rest of the block after `if (typeof x !== 'number') <leaves>` (a `return`, `throw`,
`continue` or `break`; not directly in a `switch` case). Each test implies the next, a `bool` fails
`type(x) is int`, so exactly the values the guard admitted run `N`, each copy under the facts its
test checked. Not split (the lowering above, once): a guard inside `&&` / `||` or an expression,
one in an `else if`, a binding something assigns, a binding already proven an `int` or `f64`, and a
region of more than 40 statements (nested ones counted; the code-size guard).

**`typeof x === 'object'` splits on `type(x) is dict` (J103-U3).** A test holding the term
`typeof x === 'object'` that decides every `dict` the same way (`x !== null`, `!Array.isArray(x)`
and `!`, `&&`, `||` of such terms) lowers the branch a `dict` takes first under
`if type(x) is dict:` (`x`: `dict`), then the statement as before (`if` becomes `elif`), in U2's
three positions; a `dict` subclass, another mapping and a `_JsMap` run the general copy. A copy
that would read nothing by name is not emitted. A proven `dict` reads `o.k` as
`(o["k"] if "k" in o else _JS_UNDEFINED)`, except a name `Object.prototype` holds.

**Typed bodies and the guarded entry.** A module function whose parameters carry an annotation
the guard can check (`string` and string-literal unions, `number` and numeric literals,
`boolean`, arrays and tuples, `readonly` of those, aliases of these) gets a typed body in which
those parameters hold their facts. A call whose arguments prove them calls the typed body. When
anything else can reach the function (it is exported, read as a value, or called with an argument
a call site cannot prove), the function's own name is a guarded entry:

```python
def _scan_quoted(front, pos, quote):
    if type(front) is str and _js_is_double(pos) and type(quote) is str:
        return _scan_quoted__typed(front, pos, quote)
    <the untyped body: the J86 lowering>
```

so a Python caller, an adapter or `JSON.parse` data with any value runs the untyped body and gets
JS's answer for it (`tests/types.rs` calls an exported function with an array where its
annotation says `string`). Optional and defaulted parameters are not guarded. Class methods,
constructors and closures have untyped bodies only. A call into another compiled module goes
through that module's guarded entry, and its result proves nothing. The typed body's name is
`_<name>__typed`; a collision with a source name is refused like any other.

**Not proof**, anywhere: `any`, `unknown`, `as`, `!`, `satisfies`, a return-type annotation, a
union the path does not cover, and any value from `JSON.parse`, an adapter or another module.
J87-3 dropped the J85 rule that a call of a function annotated `: boolean` is a known bool: what a
call proves is what every `return` of the body proved (the fixpoint's return facts), so
`function isIt(x: any): boolean { return x; }` is tested with JS truthiness (`tests/types.rs`,
`a_boolean_return_annotation_is_not_proof`; it changed one line of the committed `factfile.py`,
where `value.truthy` had been trusted).

**The fast paths.** Each is exact for the receiver and argument facts it requires and takes the
general helper otherwise; each helper in `src/runtime.py` returns exactly what the general helper
returns for that receiver and falls back to it for any argument its own fast case does not cover
(`proven_receiver_helpers_answer_as_the_general_helpers` fuzzes every pair; a helper mutant turns
it red).

| Construct | Proven | Lowering | Otherwise |
|---|---|---|---|
| `a === b` | both `str` (or one), both `num`, both `bool` | `a == b` | `_js_strict_eq` |
| `a + b`, `a - b`, `<` ... | both `num` | `_js_num(a + b)`, `a < b` (J85 rule, now reached through facts) | `_js_add`, `_js_lt` ... |
| `x.length` | `str` / `list` | `_js_str_len(x)` / `len(x)` | `_js_len` |
| `x[i]` | `str` / `list` | `_js_str_at(x, i)` / `_js_list_at(x, i)` | `_js_get` |
| `x[k]`, `k` a literal | a fresh tuple of more than `k` items | `x[k]` | as above |
| `xs.push(v)` | `list` | `xs.append(v)` as a statement, else `_js_m_push(xs, v)` | `_js_dispatch(...)` / `_js_m_push` |
| `xs.includes(s)` | `list` and `str`, one side pure | `s in xs` (no runtime value but a `str` equals one) | `_js_m_includes` |
| `s.includes(t)`, `s.startsWith(t)` | both `str` | `_js_str_includes`, `_js_str_starts_with` | `_js_m_*` |
| `s.indexOf(t, p?)` | `str`, `t` a `str` | `_js_str_index_of` | `_js_m_indexOf` |
| `s.slice(a?, b?)` | `str` | `_js_str_slice` | `_js_m_slice` |
| `xs.join(sep?)` | `list`, `sep` a `str` | `_js_list_join` (`str.join`, which refuses all but `str` elements, then the general join) | `_js_m_join` |
| `re.test(s)` | `regex` and `str` | `re.search(_js_code_units(s)) is not None`; J103-UX2 (row c): `s` a name, `re.search((s if s.isascii() else _js_code_units(s))) is not None` (an ASCII string is its own code units) | `_js_m_test` |
| `re.exec(s)` | `regex` and `str` | `_js_re_exec` | `_js_m_exec` |
| `s.replace(re, 'lit')` | `str`, `regex`, a literal without `$` or `\` | `_js_re_replace` (`re.sub` with the literal) | `_js_m_replace` |
| truthiness, `!s` | `str` | `s != ""` | `_js_truthy` |
| `const [a, b] = e` | `e` a fresh tuple of exactly that length | `a, b = e` | `_js_destructure` |
| `for (const [a, b] of T)` | `T` frozen, rows of exactly that length | `for a, b in T:` | `_js_get(row, i)` |
| `a + b`, `a - b`, `a * b` (J89-3) | both `num`, one `f64` | the native operator (IEEE-754; an int within 2^53 converts exactly), a `float` | `_js_num(a + b)`, `_js_mul` ... |
| `Number.isFinite(x)` (J103-U2) | `int` and pure / `f64` | `True` / `_js_math.isfinite(x)` | `_js_number_is_finite` |
| `Number.isInteger(x)` (J103-U2) | `int` and pure | `True` | `_js_number_is_integer` (the J90-P3 inline test for a name) |
| `Math.trunc(x)` (J103-U2) | `int` | `x` | `_js_trunc` |
| `BigInt(x)` (J103-U2) | `int` / `num` | `_JsBigInt(x)` / `_js_bigint(x)`, either `big` | `_js_bigint` (proves nothing: a BigInt argument comes back as it is) |
| `a + b` (J103-U2) | both `big` / both `bigint` | `_JsBigInt(a.value + b.value)` (`.value` of `_JsBigInt(<name or integer>)` is that operand) / `_js_add(a, b)`, `big` either way | `_js_add` |
| `o.k`, `o["k"]` (J103-U3) | `o`: `dict`, `k` not one of `_JS_OBJECT_PROTO_NAMES` | `(o["k"] if "k" in o else _JS_UNDEFINED)` (a name), `<o>.get("k", _JS_UNDEFINED)` | `_js_get` |
| `BigInt(Math.trunc(x))` (J103-U3) | `x` a name, `f64` and `finite` | `_JsBigInt(int(x))`, `big` | `_js_bigint(_js_trunc(x))` |
| `a / b` (J89-3) | both `num`, one `f64` | `a / b if b else _js_div(a, b)` (a name or literal `b`), else `_js_fdiv(a, b)`: Python's `/` but a zero divisor's JS answer | `_js_div` |
| a `str` binding indexed or `.length`-ed | a parameter or declared local never assigned again | its UTF-16 view `_jsu_<name> = _js_code_units(<name>)` beside the binding; `len(_jsu_s)`, `_jsu_s[i] if type(i) is int and 0 <= i < len(_jsu_s) else _js_str_at(s, i)`, `_js_units_at` / `_js_units_index_of` / `_js_units_slice` | the `_js_str_*` helpers |

Known limits: a binding's facts are met over the whole function, so one unproven assignment
(`i += used` where `used` is unproven) makes every read of it unproven; narrowing applies to
`const` bindings only and never across a loop's back edge; methods and closures are untyped.

## Typed arrays and counted loops (J89-3, #316 G3)

**`Float64Array`.** `const t = new Float64Array(n)` is a Python `list` of `float`s
(`_js_f64_new`: ToIndex of `n`, so `2.7` is 2 and NaN is 0; a negative length, or one past
2^53 - 1, is the RangeError Node throws with the value in its message; a BigInt is Node's TypeError;
an object argument, which Node would copy, and a length past 2^26 are refused at run time). A write
converts its value (ToNumber, then a float), so every element is always a float: that is the proof
the lowerings below use. The binding may only be

- indexed, `t[k]` (`_js_ta_get`): the element, or `undefined` for a numeric key that is not a valid
  index (out of range, a fraction, NaN, an infinity, the string `"-0"`); the number `-0` names
  element 0, as its key is `"0"`;
- written by index, `t[k] = v` (`_js_ta_put`): ToNumber of `v` first, then the float stored at a
  valid index and nothing stored otherwise;
- measured, `t.length` (`len(t)`, fixed when it is made);
- the keys of the key sort below.

A key that is not a number or a canonical numeric string is refused at run time (JS would read or
make an ordinary property). Anything else is refused at compile time: the array as a value
(returned, passed, aliased, iterated, spread, a method called on it), `let t = new Float64Array`,
`new Float64Array` anywhere but a `const`'s initializer, `t[k] op= v`.

**Counted loops proven once.** `for (let i = a; i < b; i += 1)` (or `i++`, `++i`, `i = i + 1`)
whose body indexes arrays by `i` itself is lowered twice: a proven copy under a guard, and the
general loop as before:

```python
i = <a>
if type(i) is int and 0 <= i and type(b) is int and b <= len(t) and type(xs) is list and b <= len(xs) and _js_doubles(xs, i, b) and _js_is_double(w):
    for i in range(i, b):  # noqa: B020
        t[i] = t[i] + xs[i] * w        # floats and proven numbers, native
else:
    while ...:                         # the general loop
```

The guard checks, once: `i` an int at least 0; `b` an int (a name the body does not assign, a
literal, or a Float64Array's length) no larger than the length of every Float64Array and every fresh
array the body indexes at `i`; every plain array the body reads at `i` a list that long whose
elements over `[i, b)` are proven numbers (`_js_doubles`: floats, and ints within 2^53, nothing
else); every `const` or parameter the body uses as an operand of arithmetic or a comparison a proven
number; and every outer `let` the body assigns and uses as an operand, when each assignment the copy
makes to it is a proven number (else the copy is made without it). It holds for the whole loop
because the body cannot change any of it: the body holds expression statements, `if`, `const` /
`let`, `return` and an unlabelled `break` only; it assigns locals, Float64Array elements at `i`
and fresh-array elements at `i` (a fresh array is a `const` bound to an array literal or to
`.slice(...)`, which no parameter can alias), pushes onto fresh arrays only, and calls adapters and
`Math.max/min/abs/floor/ceil/trunc/round/sign/sqrt` only, so no compiled code and no caller's code
runs while it loops; it reads no member but `x[i]` and a Float64Array's `.length`; it holds no
closure, no nested loop, no template. In the copy, `i` is a proven number, `t[i]` is a proven float,
`xs[i]` a proven number, and `t[i] = v` / `fresh[i] = v` are the stores themselves.

**The key sort.** `xs.sort((a, b) => t[b] - t[a] || a - b)` (or `t[a] - t[b] || a - b`) with `t` a
Float64Array is `_js_sort_by_f64`: when every item is an int index into `t` and no key it names is
NaN, the comparator is a total order (key, then index), so two stable sorts (by index, then by key)
are V8's order at C speed; otherwise V8's own sort runs with the comparator (`_js_v8_sort`, V8's
`Array.prototype.sort` step for step, so even a NaN key's inconsistent comparator leaves V8's
order). Any other comparator is the general `.sort`.

## Storage speed (J90-P, #316 G4)

Each lowering below is pinned TAKEN and answering as Node does in `tests/j90p.rs` (the probe and a
30,000-input digest of `tests/fixtures/j90p_probe.ts`); each runtime fast path is held to the
general path it shortcuts by that file's seeded fuzz.

| Construct | Lowering | Otherwise |
|---|---|---|
| `Array.isArray(x)` true, `x` a `const`, a callback parameter, or a parameter or local no assignment rebinds | narrows `x` to a list (in an `if`, the right side of `&&` / `\|\|`, a `?:` branch) | no narrowing |
| `typeof x === 'string'` / `'boolean'` / `'number'` / `'undefined'` (or `!==`) | `isinstance(x, str)` / `isinstance(x, bool)` / `_js_is_number(x)` / `x is _JS_UNDEFINED`: the one test `_js_typeof` answers that name for | `_js_typeof(x) == ...` |
| `xs.sort((a, b) => k(a) - k(b))` or `k(b) - k(a)`, `k` reads only its parameter, other bindings, members and `.get()` (no compiled class declares `get`), never a Float64Array | `_js_sort_keyed`: a stable sort by the keys when every key is a number JS holds exactly and none is NaN | the general `.sort` with the comparator |
| `new Map(Object.entries(x))`, or through a module `const` arrow `(v) => Object.entries(v)` | `_js_map_entries(x)`: a plain object's entries copied at once; when a key may be an array index, the order is settled at the first walk or write | `_JsMap(_js_object_entries(x))` |
| `for (const [a, b, , d] of xs)` (rows not proven) | `for a, b, _js_hole, d in _js_rows(xs, 4, (0, 1, 3))`: a list that long sliced at once, anything else `_js_get` of each named index | — |
| a counted loop that reads another array's `.length` (and is proven for another reason) | that array checked a list in the guard; `len(x)` in the proven copy | the general loop |

A `Map` keeps each key's `_js_key` tag mapped to its value; a key that is not its own tag (a bool,
NaN, an object, an int past 2^53) is kept beside it in `_keys`.

## Storage speed and size (J90-P2, #316 G4)

Each lowering below is pinned TAKEN and answering as Node does in `tests/j90p2.rs` (the probe and
a 3,000-input digest of `tests/fixtures/j90p2_probe.ts`, compiled as `runtime-ts/src/j90p2_probe.ts`
so `./pysem.js` is the `cmpCodepoint` adapter); each runtime fast path is held to the general path
by that file's seeded fuzz.

| Construct | Lowering | Otherwise |
|---|---|---|
| `xs.sort(compare)`, any comparator the rows below do not take | `_js_m_sort`, which runs V8's own sort (`_js_v8_timsort`): V8's order for an inconsistent comparator (a NaN key, a parity comparator) and V8's comparator calls, pair for pair | — (until J90-P2: CPython's `list.sort`, whose order differs on CPython 3.13+ and whose calls differ on every version) |
| `xs.sort((a, b) => c1 \|\| c2 \|\| ...)`, each `ci` a key difference `k(a) - k(b)` / `k(b) - k(a)` or `cmpCodepoint(k(a), k(b))` / `cmpCodepoint(k(b), k(a))` (the adapter, not a local), two parts or more, or one `cmpCodepoint` part; every `k` pure as for `_js_sort_keyed` | `_js_sort_lex`: stable sorts by each key, the last first, when every number key is a number JS holds exactly and none is NaN and every code-point key is a `str` | the general `.sort` with the comparator |
| `createHash('sha256' \| 'sha1').update(x, 'utf8').digest('hex')`, `createHash` the node:crypto adapter | `hash_hex(alg, x)`: an ASCII `str` hashed as its bytes at once, anything else the three calls with their refusals | the three calls |
| `xs.every((x) => e)` / `.some` / `.map` / `.filter`, one plain parameter, an expression body with no function (`=>`, `function`, `class`) in it | `all(e for x in xs)` / `any(...)` / `[e for x in xs]` / `[x for x in xs if e]` (a receiver not proven a list through `_js_array`), the comprehension the helper runs, `e` inline | the helper with a lambda |
| `x.length === N` (N a literal 0..16) on the left of `&&`, `x` proven a list and a `const` / stable binding, the right side `pure_test` (names, literals, member reads, `typeof`, `!`, `-`, comparisons, arithmetic, `&&` / `\|\|` / `??`, `?:`, `Number.isInteger` / `Number.isNaN` / `Array.isArray`) | the right side reads `x[k]` (k < N) as `x[k]` | `_js_list_at(x, k)` |
| a wrapped function whose guarded entry's body is the typed body line for line | one body under the function's name, the typed name bound to it (`_f__typed = f`) | both bodies |

`Number.isInteger` answers a plain int within 2^53 at once (`_js_number_is_integer`).

**The shipped support modules.** `--emit-runtime` and `--emit-adapters` write the support modules
in their SHIPPED form (`ts2py::shipped`): the leading comment block and one note line, then every
line but the full-line comments and the docstring of each function or class whose body goes on
after it; nothing inside a triple-quoted string is touched. `tests/shipped.rs` holds the shipped
runtime, and the host's `tests/shipped_adapters.rs` (bantamkit's, under `tools/ts2py-bantamkit/`)
the shipped adapters, to the source's `ast.dump` (docstrings aside), and
`runtime-py/tests/test_ts2py_fresh.py` spells the same rule. The documentation stays in the
sources, the only copies anyone edits: `tools/ts2py/python/ts2py/runtime.py` for the runtime and
the host's adapter module (bantamkit's `tools/ts2py-bantamkit/adapters.py`) for the adapters
(J90-PKG).

## Proven shapes for JSON-derived arrays (J90-P3, #316 G4)

A value read from JSON proves nothing (SUBSET.md, *Not proof*), and a TypeScript check on it
(`Array.isArray`, `every(Number.isInteger)`, a length test) proves less than a lowering needs
(`Number.isInteger` admits an int past 2^53, which `<` and `+` must round). So the shape is proven
the way the counted loop proves it (J89-3): by a guard made once, at run time, before the loop,
that checks the STRONGER property the direct reads need; a value that fails it (a string, `null`,
`-0`, a float, an int past 2^53, a length that is no multiple of the stride) takes the general
loop, which answers what JS answers. Every rule below is pinned TAKEN and answering as Node does in
`tests/j90p3.rs` (`probe()` and a 3,000-input digest over seeded malformed segment arrays read from
JSON text, `tests/fixtures/j90p3_probe.ts`), with a mutation of each shown red.

| Construct | Proven copy | Guard (once, before the loop) |
|---|---|---|
| `for (let j = a; j < b; j += S)`, `S` a whole-number literal from 1 to 1024 or a module `const` bound to one | `for j in range(j, b, S)` | as J89-3 |
| `x[j + c]`, `c` a whole-number literal or such a `const` | `x[j + c]` | `x` a list; `b <= j or j + (b - 1 - j) // S * S + c < len(x)` (the last group's read in range); with `S == 1`, `b + c <= len(x)` |
| an array some read of which (or a `const` read from it) is an operand of arithmetic, a comparison, `===`, an index, a return, or anything but a sink | its reads proven numbers | `_js_doubles(x, j, len(x))` (`_js_doubles(x, j, b)` for `x[j]` at stride 1, as before) |
| an array every read of which lands only in a SINK: a `const`'s initializer whose name then lands only in sinks, an array literal's element, `push`'s argument, a bare name tested by `if` | its reads `x[j + c]` as they are, proving nothing | bounds alone (no element check: a string array is read directly) |
| a counted loop nested in the body (`for (let k = s; k < e; k += S2)`) | lowered with its own guard and copy, per entry, inside the copy; the outer copy's proven bindings stay proven in it | the outer guard checks every array the inner loop reads by `k` is a list |
| `throw new Error('literal')`, array literals, `push` of an array literal onto a fresh array | in the copy (no compiled code runs) | — |

The general loop of a copy (what a failed guard runs) holds no copy of a nested loop of its own:
it is the rare path, lowered once. Two smaller rules ride with these: `Array.isArray(x)` is
`isinstance(x, list)` inline (`_js_is_array`'s own test; a match array is a list subclass), and a
proven number named once is tested `x != 0 and x == x` (falsy for `0`, `-0` and NaN) instead of
`_js_truthy(x)`.

**One body up to temporaries.** J90-P2's one body for a wrapped function whose guarded entry is
its typed body line for line now compares the two bodies up to the compiler's own temporaries
(`_js_caught`, `_js_error`, `_js_fn`, `_js_arg`, `_js_t`, `_js_first`, `_js_obj`, `_js_switch`,
`_js_item` followed by digits, renumbered in order of first appearance): each is local to its
body, so two bodies that differ only in those numbers are one function. It removed about 25 KB of
committed `_generated` source (a typed body with a `try` differed only there).

`decodeSegments` (storage/hotindex.ts) is written for the strided copy: a segment's five numbers
read once at `j + 0..4`, the run one nested counted loop, `names` read only as values
(`ArrayLike<string>`, so it has one body); Node's answers before and after are equal over 20,000
seeded inputs, malformed ones included.

## Classes (J86)

| Construct | Lowering | Preserved |
|---|---|---|
| `class C { ... }` | `class C(_JsObject):` (exported: as written; else `_C`), with `_js_name`, `_js_own` (fields, methods, getters) and `_js_own_methods` | a reflective read (`_js_get(x, "k")`, `k in x`, `Object.keys(x)`) sees exactly the members JS would, nothing Python adds |
| field `x = e;` / `x: T;` | `self.x = e` / `self.x = _JS_UNDEFINED` at the start of `__init__`, in declaration order | ES2022 class fields (`target: ES2022`): own properties, initialised before the constructor body runs |
| `constructor(p) { ... }` | `def __init__(self, p, *_):` (fields first, then the body) | extra `new` arguments ignored |
| `constructor(p) { super(m); ... }` in a class that extends an Error class (J103-U4) | `def __init__(self, p, *_):`, `<Base>.__init__(self, m)`, the fields, then the rest of the body | ES2022 order: the base constructor, then the fields, then the body; `super(...)` first and only once; `new.target.name` is the constructing class's name (`_js_new_target_name`) |
| method `m(p) { ... }` | `def m(self, p):` | a body that can run off its end returns `undefined` |
| getter `get g() { ... }` | `@property def g(self):` | |
| `class E extends Error {}` (J87-3: or `extends` an adapter Error class such as `BantamError`, or a class declared above that extends one) | `class E(_JsError):` (`class E(BantamError):`) | `e.message` is the argument (as `String()`), `e.name` is `"Error"` (inherited, as JS gives every subclass that does not set its own), `String(e)` is `name: message`; `e.name = "X"` makes an own `name`, and so does a class field `override name = 'X'` (J89-5a: set after the base constructor, as JS defines a field once `super` returns); a `_JsError` is a Python exception, `_JsTypeError` also a Python `TypeError` |
| `Object.freeze(this)` | `_js_freeze(self)` | a later write raises JS's TypeError (`Cannot assign to read only property 'v' of object '#<C>'`) |

Refused in a class: `static` members, computed or `#private` keys, setters, accessor properties,
decorators, `abstract`, `extends` anything but an Error class (`Error`, an adapter `ErrorClass`, or a
class declared above extending one), in a class that extends `Error` a constructor whose first
statement is not `super(...)`, a second or nested `super(...)`, `this` in `super`'s arguments and a
`return` of a value (J103-U4: a constructor that opens with `super(...)` is accepted; any `super`
elsewhere and any `new.target` but `new.target.name` in a constructor stay refused), a member whose name is a Python keyword or starts with `_` (the
runtime's own attributes do), and on an Error subclass a member named `args`, `with_traceback` or
`add_note` (Python's exceptions carry those).

**A `[[python_args]]` class (J103-U4).** A class a host's `[[python_args]]` row names (it must
`extends Error` itself) is built on `_JsPyArgsError`: Python callers construct it as CPython
constructs an exception (any arguments; `args`, `str()`, `repr()` and pickling are `Exception`'s),
while compiled code reads JS's face (`message` is the first argument as `String()`, `name` as for
every Error). Its constructor, if it has one, must pass its parameters to `super` unchanged; its
compiled subclasses inherit the construction. J103-UX (review F2): in its own constructor
`this.k = v` is `_js_init_own(self, "k", v)`, and `_JsPyArgsError` sets `message` the same way:
neither is set where a Python subclass defines the attribute itself (on the instance before
`super().__init__`, as a class attribute or a property, `_js_user_defines`), so such a subclass's
`name` and `message` are its own, as they were on the v0.40 `Exception` base. J103-UX2 (row d): a constructor whose body only writes `this.k = new.target.name` or `this.k = '<string>'` (and a class with no declared field) starts with a one-frame path for a plain construction: when the instance has no attribute yet, its `args` are the call's, and its class is a compiled one (`_JS_PY_ARGS_NAMES`, filled when the class is made) or a hand-written subclass none of whose own classes defines a key written there (`_js_py_args_plain`, read from the classes' live `__dict__`), `message` and each `k` go straight into `__dict__` in the general steps' order; anything else (an attribute set before `super().__init__`, other arguments to `super().__init__`, a second `__init__` call, a subclass's own `name` / `message`) takes the general steps, which follow unchanged. The row's `doc` becomes the class's `__doc__` (`_js_class_doc`, after the class statement, so mypyc's filler does not replace it). bantamkit's `BantamError` is the one such class.

## Modules and the adapter seam (J86)

J88-2: `import * as fs from 'node:fs'` (a namespace import of a `node:` builtin) is accepted, and
`fs.name(...)` is that module's adapter row (the host's table); a name with no row is refused at
compile time, and a namespace import of anything else stays refused. An adapter may be a
constant (`LOCK_STALE_MS`), read by name. An adapter function may be called with `...xs` of an
array proven a list. J103-UX2: an adapter function whose row's `module` is a TypeScript file the
compiler can read (and that is not compiled in the same call) answers its declared return type
there: `values['store']` of a `Record<string, unknown>` answer and `originStat(p).present` of an
object-type answer are data reads (J103-U5 rows 2 and 3), lowered to `_js_get`, which still
refuses at run time a method of whatever the Python adapter answered. A row without a declared
return type, a `promise = true` row and a cast keep the by-name rule.

- Several modules compiled in one run (`--out-dir`) import each other: `import { a } from
  './m.js'` in a module whose path is `runtime-ts/src/memory/x.ts` resolves to
  `runtime-ts/src/memory/m.ts`; if that is one of the inputs, the import is
  `from .m import <a's Python name>` (classes keep their name). The modules form a package, so
  `--runtime-module` (and the adapter module) must be importable from it.
- J90-2: two (or more) modules of one run may import each other (an import cycle: `hotindex.ts`
  and `memory/store.ts`). An import whose module imports this one back, directly or not (value
  imports only), is written at the END of the Python module (`from .m import a  # noqa: E402`), on
  every side of the cycle, so Python can import the cycle from either side with no name unbound. A
  name of the cycle may not be read while a module is executed (a module-level `const` / `let`
  initializer): refused, `module-level use of <name>, imported in an import cycle`.
- J90-3: a RE-EXPORT, `export { a, type T } from './m.js'` (`storage/index.ts`), binds each value
  name as `import { a } from './m.js'` would (a compiled module of the run, at the end of the module
  when it is in a cycle, or an adapter row) and exports it; a type is dropped. A renamed re-export,
  `export *`, and a name neither a compiled module nor an adapter row provides are refused. Another
  compiled module cannot import a name THROUGH the re-export (the re-exporting module's export table
  lists only what it declares): such an import is refused as one the module does not export.
- J90-3: a CONSTANT of a namespace-imported Node module (`path.sep` under `import * as path from
  'node:path'`) is its adapter row of kind `Constant`, read by name; any other member read of the
  namespace stays refused.
- Any other import resolves only through the HOST's adapter table (#337): the `[[adapter]]` rows
  of the file `--config` names (`src/host.rs`; the compiler declares no row of its own). A row
  names the TypeScript module (or a Node global such as `TextDecoder`), the name, the Python name
  in the host's `adapter_source` (`--emit-adapters <file>` writes it, importing the runtime from
  `--runtime-module`), and the reason the hand-written Python is the same function; a row with no
  reason is refused when the file is read. bantamkit's rows and their measurements:
  `tools/ts2py-bantamkit/ts2py.toml` and `RULES.md`, Adapters.
- J87-3: a Node builtin module (`import { join } from 'node:path'`) is looked up in the same table
  under its specifier (`node:fs`, `node:path`); `process.env` is a global row.
- An import with no compiled module and no row is a compile error naming it:
  `<path>:<line>:<col>: unsupported import of pyRepr from ./pyfs.js: no compiled module and no declared adapter: pyRepr`.
- Renamed imports and exports, default and namespace imports, and side-effect imports are refused.
- J89-4a: an `ImportedClass` row (`HotIndex`, `ColdIndex`) is a class whose methods dispatch
  (`_js_invoke`, or `_js_dispatch` where a builtin shares the name) only in a module that imports
  it, so its method names do not turn every `Set.add` of the call into a dispatch; naming one of
  them as a value is not refused at compile time (`pool.names` of a plain object reads the
  field), and on an instance the runtime refuses it (`_js_object_get`). `Buffer.byteLength(s,
  'utf8')` is a global row; `statSync(p, {bigint: true})` answers `BigIntStats`.

## Names

- A module-level **exported** name is `snake_case(name)`: `touchesRefusal` -> `touches_refusal`,
  `plan` -> `plan`. An acronym run is one word (`parseJSONValue` -> `parse_json_value`); an
  all-caps name (`MAX_WIDTH`) is kept.
- A module-level **non-exported** name is `_` + `snake_case(name)`: `readNodes` -> `_read_nodes`.
- J86: a class keeps its name (`PyScalar`), with `_` when it is not exported (`_Emitter`); its
  members keep their JS spelling (`self.bestWidth`, `def writeIndent(self)`), because a
  reflective read looks them up by that spelling.
- A local or parameter is `snake_case(name)`: `nodeId` -> `node_id`.
- A Python keyword gets a trailing `_` (`lambda` -> `lambda_`); so does any name (J89-2: a
  local or parameter too, not only a module-level name) that would shadow a builtin the runtime
  support or a generated body calls (`len` -> `len_`, `type` -> `type_`): since J87 a function
  body itself spells `type(x) is str` in its guarded entry, so a parameter named `type` made the
  guard call the string.
- Two different source names that fold to one Python name are refused (`name collision`).
- Identifiers starting `_js`, `_Js` or `_JS` are reserved for the runtime support and refused.

## Output

- Line 1: `# Generated by tools/ts2py from <path>. DO NOT EDIT: ...`; line 2:
  `# source-sha256: <sha256 of the source bytes>`; line 3: `# ruff: noqa: E501, B023`.
  E501 because generated lines are not wrapped; B023 because the only lambdas are callbacks a
  helper calls before the enclosing statement finishes, so a loop variable they read is never
  stale.
- Deterministic: the same source bytes give byte-identical output, from any working directory.
- By default the runtime support (`src/runtime.py`, pure standard library) is inlined, so the
  module stands alone. `--runtime-module <module>` imports the helpers the module uses from
  `<module>` instead, and `--emit-runtime <file>` writes the support module to `<file>`.
- J86: with `--out-dir <dir>`, every input becomes `<dir>/<stem>.py`; imports between them and
  from the adapter module (`--adapter-module`, default `._ts2py_adapters`) follow the runtime
  import. `--emit-adapters <file>` writes `src/adapters.py`, importing the runtime from
  `--runtime-module` (default `._ts2py_runtime`). Adapter classes subclass the runtime's
  `_JsObject`, so modules that use them import the runtime rather than inline it.

## Async functions (J103-C1, owner ruling R1 2026-12-11; the mixed mode, J103-UM1..UM5)

**R1 as amended by the owner (2026-12-12, mixed mode 4): async erasure by default; a function the
host file marks kept, because its TS runs work at once, is `async def` in Python, reached from sync
code only through a named boundary.** The host file chooses, per function, one of the kinds below;
the compiler checks every row against the TypeScript and never infers one (mixed mode 1). No
Python public name becomes async (mixed mode 2): a kept body is module-private, an exported one
under the private name `_js_kept_<name>` with its public name a sync `def` or absent (owner ruling
2026-12-13, *Kept exports*), and a host callback is no export. **The Python public name of an
async TypeScript export is sync by ruling**: TypeScript's `await f()` is Python's `f()`.

| kind | host row | TypeScript | Python | reached from | cost (measured, this machine, CPython 3.12.13, Node v26; ms) |
|---|---|---|---|---|---|
| erased (default) | none | `async function`, async method | `def`; `await e` is `e` | as the operand of `await`, anywhere | a plain call (0.000024 per call, pure and mypyc; Node's `await` of an async function 0.000024) |
| kept | `[[async_kept]]` | a top-level `async function` or an instance method (an exported function, or a public method of an exported class, with `public`: *Kept exports*); or a `promise = true` adapter whose Python is a top-level `async def` | `async def`; each `await` a real one | a kept function, a boundary, a host callback | per form inside a running loop (*Concurrent forms in kept functions*, the cost table) |
| boundary | `[[async_boundary]]` | a top-level `async function` (may be exported: it stays a `def`) | `def`; its `await k(...)` of a kept function is `_js_run_sync(k(...))` | sync code | per crossing 0.101 with no loop running, 0.144 when a loop runs (the worker-thread path); pure and mypyc alike |
| host callback | `[[async_callback]]`, on a registration adapter's parameter | an async arrow, an async arrow a `const` holds for one, or a kept function, handed to that parameter in a function body | a nested `async def` (or the kept function) handed over unstarted; the host awaits it on its own loop | the host only | per request 0.053-0.055 (a handler with one kept call), 0.082-0.084 (a handler that samples the client through a kept chain); Node 0.0002 / 0.0005 |

**Choosing the kind for a site (the porting recipe).** (1) A function whose TypeScript runs one
thing at a time is ERASED: leave it alone, and put each I/O call behind an adapter row
(`promise = true` when the TypeScript answers a Promise). (2) A function whose TypeScript runs work
at once (a promise held, combined or chained; `Promise.all` / `allSettled` / `race`; `.then`;
an async arrow; `for await`) is KEPT, and so is every async function it starts or awaits that
itself awaits (the compiler names each one missing). (3) Sync code that needs a kept function's
answer reaches it through ONE boundary per entry point, never in a loop (a crossing costs about
4,000 sync calls). (4) An async function a HOST calls on its own event loop (a protocol server's
request handler, a callback the host awaits while it serves other requests) is a HOST CALLBACK:
the host's registration function gets an `[[async_callback]]` row, and every async function the
callback awaits that itself awaits is kept. A host's loop-bound call (one that needs that loop and
its session, as a server's request to its client does) is a kept adapter, awaited only from kept
code. The sequential lowering of `Promise.all` under erasure is not built (mixed mode 6).

Lowered by erasure: an `async function` (module level) and an async method (instance or static)
are plain `def`s, and `await e` is `e`. The generated Python is synchronous; I/O stays behind the
host's adapters, and an adapter function whose TypeScript answers a `Promise` says so in its row
(`promise = true`, `host.rs`): its Python is the synchronous function answering what the Promise
resolves to. J103-CX: the compiler holds each function row to its TypeScript export when the row's
module can be read (its path relative to the working directory, as the inputs are): `promise =
true` exactly when the export is `async`, declares a `Promise` return, or is a `const` annotated
with a function type answering one. Otherwise the compile stops at the export, with
`adapter row without promise = true, for a function answering a Promise` or `promise = true on an
adapter row, for a function answering no Promise`. A module it cannot read (a Node builtin) is not
checked.

**The rule: every async call is the operand of `await`** (`await f(x)`, `return await f(x)`,
`(await f(x)) * 2`, inside `try` / `catch` / `finally`, a loop, a condition, a template literal, an
argument list). An async call is a call of: an `async function` this module declares or imports
from a compiled module of the call; a `promise = true` adapter (imported, global, or of a
namespace-imported module); a binding (parameter, `const`, `let`) annotated with a function type
answering a `Promise`, directly or through a type alias of one, generic or not (in any module of
the call: `type Sampler = (q: string) => Promise<unknown>`, `type AF<T> = (x: T) => Promise<T>`
used as `AF<number>`); a member any compiled module of the call declares async (an async method;
a class field, parameter property, interface or object-type member typed as a function answering
a `Promise`; a method signature answering a `Promise`). J103-CX: an object type counts wherever a
module-level declaration writes it, at any depth: an alias, an interface, a class member's type,
a function's or module-level arrow's parameters and return, a module-level variable's annotation
(`o: { start(): Promise<void> }`, `{ inner: { start: Fn<void> }[] }`). Members are matched by NAME
whatever the receiver, since ts2py has no type checker: a same-named sync member elsewhere is held
to the rule too (an extra refusal, never a silent difference). J103-H1 (CX-8): except where the receiver's
declared type (an interface, an object-type alias or literal on the binding) makes the member a
property holding a function that answers a primitive (`boolean`, `number`, `string`, `bigint`,
alone or with `null` / `undefined`), where TypeScript lets no async callable stand: `options.ask ??
null` with `ask?: (() => boolean) | null` is read as the sync property it is.

**J103-CX: a Promise-callable binding is called, or read only where the read cannot start a call
unseen:** as the callee of an awaited call; tested against `null` / `undefined` or for truth
(`s === null`, `s != null`, `if (s)`, `!s`, `s ? a : b`, a `while` / `for` test); as the
initializer of a binding, or the right-hand side of an assignment to a binding or member, itself
annotated Promise-callable (`const g: Sampler = s`, `this.send = send`); as the argument for a
parameter annotated Promise-callable of a module-level function or class constructor of the call
(`await relayVia(s)`, `new Relay(s)`; matched by the callee's name, and a name two modules declare
keeps only the parameters both annotate so). Any other read is refused: an alias without the
annotation (`const g = s`), an array or object literal (`[s]`), an argument for a parameter not
annotated so (`call(s)` where `call(cb: (x: number) => unknown)`). So compiled code never holds
such a callable where a call of it would not be checked. An async member is read the same way
in a `null` / `undefined` comparison or a truth test (`if (this.send === null)`, `!this.send`,
J103-CX review F4), and nowhere else.

Under the rule an awaited call has run to its end, its effects and its throw included, before
anything after the `await` runs, on Node and in Python alike, so effects happen in the same order
and the same exception escapes on both sides. Nothing in the subset can create or hold a Promise:

| Refused | Sentence (`unsupported <construct>: <snippet>`) |
|---|---|
| an async call that is not the operand of `await` (dropped, held in a binding, returned without `await`, inside a conditional that is awaited) | `async call anywhere but as the operand of await` |
| an async function (or `promise = true` adapter) named but not called | `async function used as a value (it may only be called, as the operand of await)` |
| an async member read but not called (other than in a `null` / `undefined` comparison or a truth test), or destructured | `async member read as a value (it may only be called, as the operand of await)` |
| J103-CX: a Promise-callable binding read anywhere the rule above does not allow | `Promise-callable binding read as a value (it may only be called, as the operand of await)` |
| J103-CX: an object type written inside a function body, on a binding or in a cast (`as`, `satisfies`, `<T>`), with a member answering a `Promise` that no module-level declaration of the call declares async | `async member of an object type written inside a function (declare the type at module level)` |
| `Promise` itself (`new Promise`, `Promise.all`, the name as a value) | `Promise (each async call is awaited where it is made)` |
| `.then` / `.catch` / `.finally` (unless a compiled class declares the method) | `promise method .then (await the async call instead)` (`.catch`, `.finally`) |
| a parameter, `const` or `let` annotated `Promise<T>` / `PromiseLike<T>`, directly or in a union. J103-CX (review F5): a class field so typed (`p: Promise<number> \| null = null`), or a binding typed through an alias (`type P<T> = Promise<T>`, `p: P<number>`), is NOT refused. Compiled code cannot fill one (every way to make a Promise is refused here), and what a caller puts there can only be awaited, which both sides answer alike (measured by the review: same output) | `Promise-typed binding (an async call is awaited where it is made)` |
| an async arrow function (module `const`, callback, local) | `async arrow function (declare an async function instead)` |
| `async function*` | `async generator function` |
| `for await` | `for await` |
| `await` at module level | `await outside an async function` |

J103-UM2: in an async function that is erased or a boundary, the `Promise`, `promise method`,
`async arrow function` and `for await` sentences end with a hint, `; to run work at once, give <f>
and the async functions it starts async_kept rows` (`<f>` the function), before the snippet: in a
kept function those forms are real concurrency (*Concurrent forms in kept functions*, below).

**Residual, by design (not a difference the subset can close).** On Node other code may run at an
`await` (an event, or another request the MCP server is serving concurrently); Python's synchronous
code cannot interleave. Within one call chain the order is the same; across concurrent callers
on Node it is not modelled by erased code (J103-UM3: a host callback and its kept chain model it,
*Host callbacks* below). And a Promise-answering callable that a caller OUTSIDE compiled code
passes in through a parameter whose annotation does not declare it so (TypeScript accepts
`(q) => Promise<T>` where `(q) => unknown` is expected) is not seen. Compiled code itself cannot
make or pass on such a value: every way to make one is refused above, and (J103-CX) a
Promise-callable binding is only handed to a binding or parameter annotated so. An object type
written only inside a function body is reached only through `unknown`, `any` or a cast; on a
binding or a cast it is checked (the table), elsewhere (a callback's return annotation, a type
argument) it is not read.

### Kept async functions and boundaries (J103-UM1, owner rulings 2026-12-12)

R1 as amended by the owner (2026-12-12, mixed mode 4): **async erasure by default; a function the
host file marks kept, because its TS runs work at once, is `async def` in Python, reached from sync
code only through a named boundary.** The mode is chosen per function by explicit host rows,
checked by the compiler, never inferred (mixed mode 1):

```toml
[[async_kept]]      # Python `async def`; its `await` of a kept function stays `await`
module = "src/app.ts"
name = "sample"
why = "its TS runs work at once: ..."

[[async_boundary]]  # erased (`def`); its `await` of a kept function is `_js_run_sync(...)`
module = "src/app.ts"
name = "render"
why = "the sync entry into the kept path"
```

- A **kept** function is a top-level `async function` of a compiled module (an exported one
  says what its Python public name is, mixed mode 2: no Python public name becomes async; *Kept
  exports*, J103-UM5), or a `promise = true` adapter function whose Python (the adapter module)
  is a top-level `async def`. A kept module function is an `async def`
  with one body (no typed twin); in it `await k(...)` of a kept function is `(await k(...))`, and
  `await e(...)` of anything else is erased as R1 says (an erased callee is called plainly, and so
  is a boundary: it then crosses on a worker thread, below), except a call through a
  Promise-callable binding, which is a real await and makes the function run work at once
  (J103-UM3, *Host callbacks*).
- A **boundary** is a top-level `async function` of a compiled module, erased as R1 says, in which
  each `await k(...)` of a kept function is `_js_run_sync(k(...))` (mixed mode 3: nowhere else).
- **`_js_run_sync(coro)`** (the runtime): with no event loop running in the thread,
  `asyncio.Runner` with the eager task factory runs the coroutine to its end; with one running (a
  kept function reached the boundary through erased code: a nested or re-entrant crossing), a
  private loop on a worker thread runs it while the caller's thread blocks (`asyncio.run` inside
  a running loop raises `RuntimeError`). Its value is the answer; its exception leaves as itself.
  The coroutine sees a copy of the caller's context variables. Interrupted while it waits
  (`KeyboardInterrupt`), it cancels the coroutine and waits for the worker, so no thread is left.
  A crossing costs 0.101 ms with no loop running and 0.144 ms on the worker-thread path, pure and
  mypyc alike (J103-UM1, best of 7; a sync call is 0.000024 ms): keep boundaries at entry points,
  never in a loop. A boundary may hand its caller's Promise-callable argument into the kept chain:
  a Python caller's plain function or `async def` both work there (J103-UM3, *Host callbacks*).

Refused, one sentence each (`unsupported <construct>: <snippet>`; the host-file ones are the file's
own errors):

| Refused | Sentence |
|---|---|
| a kept function called but not awaited in a kept or boundary function (from sync code, held, returned) | `call of a kept async function anywhere but as the operand of await in a kept or boundary function` |
| `await` of a kept function in a function with neither row (a function that needs a row and has none) | `await of a kept async function in an erased function (give the caller an async_kept or an async_boundary row)` |
| `await` of a kept function in a kept function where the lowering writes a lambda (the right side of `&&`, `\|\|`, `??`) | `await of a kept async function inside &&, \|\| or ?? (await it in its own statement)` |
| a kept function named but not called | R1's `async function used as a value (it may only be called, as the operand of await)` |
| a row on a function that is not `async` in TypeScript | `async_kept row for a function that is not async in TypeScript` (`async_boundary ...`) |
| a kept row on an exported function that does not say what its public name is; one exported through an `export { ... }` list | J103-UM5's sentences (*Kept exports*) |
| a kept row on a function that awaits no kept function | `async_kept row for a function that needs no event loop` |
| a boundary row on a function that awaits no kept function | `async_boundary row for a function that awaits no kept function` |
| a row naming no top-level function of its module (a module compiled in the call) | `async_kept row naming no top-level function of the module: <name>` (`async_boundary ...`) |
| host file: a row with no why; a function named twice (kept or boundary, not both); a boundary row on an adapter; a kept row on an adapter that is not a `promise = true` function, or whose Python is not a top-level `async def` | `async_kept <name> of <module>: no why`, `...: declared twice (a function is kept or a boundary, not both)`, `...: an adapter cannot be a boundary`, `...: its adapter row needs kind function and promise = true`, `...: the adapter module defines no top-level async def <py_name>(...)` |

A row whose module is not compiled in the call is not checked by that call (a host compiles its
modules in several calls, as for `[[rebound]]`). The sequential lowering of `Promise.all` under
erasure is not built (mixed mode 6): in an erased function the concurrent forms stay refused (with
the hint above). The first real use is job O's MCP handlers (mixed mode 5), which also need a host
callback (*Host callbacks*, below); `tests/async_mixed.rs` proves the mode on a fixture.

### Concurrent forms in kept functions (J103-UM2)

Inside a kept function the forms that run work at once are real concurrency, ordered as Node
orders them: a JS promise is an `asyncio.Future`, and each JS microtask job is one loop callback,
so the generated Python takes the loop turns Node takes microtask turns, form by form
(`tests/j103_um2.rs` compares every effect, turn by turn, with Node: pure Python and a mypyc
build).

| TypeScript, in a kept function | Python |
|---|---|
| a kept call held, combined or chained (not awaited at once): `const p = k()`, `[k(1), k(2)]` | `_js_start(k())`: an eager task, run up to its first `await` at the call, as JS runs it |
| `await e` in a kept function that runs work at once, or shares a task with one that does (below) | `(await _js_await(e))`: one loop turn after `e` settles, at once when it is not a promise |
| `Promise.all([...])`, `Promise.allSettled([...])` over an array literal or the `.map` of one with an inline arrow | `_js_promise_all([...])`, `_js_promise_all_settled([...])`: values in order, or the first rejection in time (the other members run on; a later rejection is observed, so never reported); `allSettled` answers `{status, value}` / `{status, reason}` objects |
| `Promise.race([...])` over a non-empty array literal | `_js_promise_race([...])`: the first member to settle |
| `p.then(f)`, `p.then(f, g)`, `p.catch(g)`, `p.finally(h)` with inline arrow handlers (sync or async) | `_js_then(p, f, g)`, `_js_finally(p, h)`: each handler in a job after `p` settles; a promise a handler answers adopted a job later (NewPromiseResolveThenableJob); `finally` built from `then` as the spec builds it; a throw in a handler rejects |
| `const f = async (...) => ...`; an async arrow as a handler or a combinator's `.map` callback | a nested `async def` (a handler or callback is started through `lambda *_js_a: _js_start(...)`) |
| `for await (const x of [...])`, `for await (const x of call())` | `async with _JsForAwait(...) as it:` over a list (each member awaited: two jobs after it settles, two at the end, one to close it early) or an async iterator (one job after each `next()` settles; an early exit by `break`, `return` or a throw in the body awaits its `aclose`, as JS calls `return`; a rejecting `next()` does not close it) |
| a value `for await` cannot iterate | V8's TypeError: `Cannot read properties of null (reading 'Symbol(Symbol.asyncIterator)')`, `f(...) is not a function or its return value is not async iterable`; at run time, outside the subset: a string, a Map, a Set or a generator (JS iterates them synchronously) |

**Which kept functions await for real.** A kept function that uses one of the forms above runs work
at once, and so does every kept function joined to it by a kept call, either way (a closure over
the kept-call edges, `Assume::concurrent`). Each `await` in those is `_js_await`, one real turn;
the other kept functions keep UM1's emission. In them the `await` of an erased async function that
itself awaits would run to its end before any other task moves (Node interleaves its awaits), so
it is refused; an erased async function that never awaits runs to its end at the call on both
runtimes and is allowed.

**`_js_run_sync` refuses what it would leave running.** WAS (J103-UM2): the crossing drained, so
a task the kept call left running (a member of a rejected `Promise.all`, a `race` loser) ran to its
end before the sync caller continued, where Node runs it after the caller resumes: a silent
difference (J103-UX review F3). NOW (J103-UX): when the kept call answers or throws with another
task still running on its loop, every such task is cancelled and the crossing raises
`TypeError("ts2py: a kept call that leaves work running when its boundary answers is outside the
subset (Node runs that work on after the caller resumes; a synchronous caller cannot)")`; a
`ts2py:` refusal one of those tasks raised wins. Interrupted (`KeyboardInterrupt`), every task is
cancelled and no thread is left.

**Cost per form** (J103-UM2, `tests/fixtures/async_concurrent/` scenarios, ms per call, 200 calls
each, load 4-7; each Python figure includes one `_js_run_sync` crossing of about 0.1 ms; the
helpers are Python callbacks on asyncio, so mypyc gains 3-12 %):

| scenario | pure | mypyc | Node |
|---|---|---|---|
| eager tasks | 0.217 | 0.232 | 0.006 |
| `Promise.all`, all fulfilled | 0.288 | 0.274 | 0.002 |
| `Promise.all`, rejections | 0.333 | 0.322 | 0.004 |
| `allSettled` | 0.225 | 0.208 | 0.004 |
| `race` | 0.374 | 0.360 | 0.005 |
| `.then` / `.catch` / `.finally` chains | 0.683 | 0.656 | 0.007 |
| async arrows | 0.402 | 0.392 | 0.004 |
| `for await` over arrays | 0.570 | 0.504 | 0.013 |
| `for await` over async iterators | 0.461 | 0.444 | 0.014 |
| `for await` over what JS cannot iterate | 0.203 | 0.189 | 0.015 |

Refused, one sentence each (`unsupported <construct>: <snippet>`):

| Refused (in a kept function) | Sentence |
|---|---|
| `await` of an erased async function that awaits, of a boundary, of an imported async function or of a non-kept promise adapter, in a kept function that runs work at once | `await of an erased async call in a kept function that runs work at once (Python finishes it before any other task moves, Node interleaves its awaits: give it an async_kept row)` |
| `await` where the lowering writes a lambda (`&&`, `\|\|`, `??`), in such a function | `await inside &&, \|\| or ?? in a kept function that runs work at once (await it in its own statement)` |
| a promise (a combinator, a chain) dropped, or anywhere but awaited, combined, chained or held in a `const` (a kept call so placed keeps UM1's `call of a kept async function ...` sentence) | `promise that is not awaited, combined, chained or held in a const (Node reports a rejection nobody observes, Python does not)` |
| a promise `const` read anywhere but where it is awaited, combined or chained | `promise held in a const read anywhere but where it is awaited, combined or chained` |
| a promise `const` not observed in its own block before an `await`, `return`, `throw`, `break`, `continue` or the function's end | `promise held in a const and not awaited, combined or chained in its own block before the function waits or leaves (...): a rejection there would go unobserved` |
| `Promise.any` | `Promise.any (AggregateError is not in the subset)` |
| `Promise.race` over anything but a non-empty array literal (`Promise.race([])` never settles) | `Promise.race over anything but a non-empty array literal (an empty one never settles)` |
| `Promise.all` / `allSettled` over anything else | `Promise.all over anything but an array literal or the .map of one with an inline arrow` |
| `.then` with more than two arguments (`.catch` / `.finally` more than one) | `promise method .then with 3 arguments` |
| a handler that is not an inline arrow | `promise method .then handler that is not an inline arrow` |
| an async arrow anywhere else (passed to a function, returned, a field), other than a host callback (*Host callbacks*) | `async arrow function anywhere but a const, a promise handler or the .map callback of a combinator in a kept function` |
| `for await (let x ...)`, a pattern | `for await over anything but a const name` |
| `for await` over anything but an array literal or a call | `for await over anything but an array literal or a call` |

`Promise.resolve` / `Promise.reject`, `new Promise` and an async arrow outside a kept function stay
refused by R1's sentences (an async arrow outside a kept function is accepted only as a host
callback or held in a `const` for one: *Host callbacks*).

**The three J103-UM2 residuals, closed (J103-UX, review F3; amended by J103-UX3, review 2).** Each
was an accepted program that answered differently from Node; each now answers as Node or is refused
at run time.
(1) *A timer racing microtask work.* On the loop a BOUNDARY makes (`_js_run_sync`), JS jobs run
first (`_js_jobs_first`, applied when the loop is made): every timer it schedules (`call_at`, which
`call_later` and `asyncio.sleep` reach), every I/O event it reads (`_add_callback`), every signal
(`_add_callback_signalsafe`) and every callback another thread hands it (`call_soon_threadsafe`, an
executor's answer) is a `_JsMacrotask` that waits while any other callback (a JS job: a task step, a
future's callback) is ready, in the context its caller gave it, as Node runs every microtask before
a timer, an I/O callback or a threadpool answer. Nothing else runs on that loop. A HOST's loop is
never changed (*A host's loop*, below). (2) *Work left running at the crossing*: refused, except a
host's coroutine nothing waits on any more (*What a kept call leaves behind*, below). (3) *A throw
between a promise `const` and the statement that observes it.* A kept block that holds a promise in
a `const` is emitted inside `try: ... except Exception: _js_unobserved(_js_liveN); raise`; the
`const` joins the block's live list and each observation (`_js_seen`) takes it out. On a throw, a
promise still in the list that is rejected raises `TypeError("ts2py: a throw that leaves a promise
held in a const rejected with nobody observing it is outside the subset (Node reports a rejection
nobody observes and exits)")`; a fulfilled one is dropped silently, as on Node; a pending one is
watched (below). Proven on `tests/fixtures/async_residuals/` (`tests/j103_ux.rs`: 9 scenarios at a
boundary, Node exit codes pinned, and one on a host's loop; pure and mypyc).

**A host's loop (J103-UX3, review 2 B1).** J103-UX applied `_js_jobs_first` to a host's loop at the
first kept step on it, for good: the host's own timers, readers, thread hand-offs and executor
answers then waited behind ANY ready callback (a host task that polls with `await asyncio.sleep(0)`
starved them for ever), `asyncio.timeout` and anyio task groups hung, two of three signals were
dropped and a `call_later` ran outside its context. Now no attribute is set on a host's loop, none
of its methods is replaced and none of its callbacks is wrapped: host work runs as the host's loop
runs it, while kept work runs on it and after. What Node guarantees is kept on the kept side alone
(`_JsHostLoop`, a state held weakly per loop): a kept step that waited on the host (on an awaitable
this runtime did not make, or on the task of a host `async def` that itself waited on a future)
resumes only once no kept JS job is ready, and several host completions are observed in the order
the host's loop delivered them. A generated module that defines an `async def` names itself to the
runtime (`_js_kept_module(__name__)`), which is how a kept coroutine is told from a host's. A loop
that is not a `BaseEventLoop` (uvloop) is still refused: `ts2py: a kept body on an event loop that
is not asyncio's own (a BaseEventLoop) is outside the subset (the turns its tasks take are not known
to be asyncio's, so JS job order is not known to hold on it)`. No program is newly refused on a
host's loop. The limits that remain, on a host's loop only:
- Two host completions that fall due in the same turn of the host's loop are observed in the order
  that loop ran their callbacks (asyncio's: timers by deadline then the order scheduled, then I/O),
  which is not always Node's order for a timer against an I/O event.
- A host adapter's own continuation (the lines of a host `async def` after its `await`) and
  anything the host itself scheduled run when the host's loop runs them, also while kept JS jobs
  are still ready: only the KEPT step that waits on the adapter is held back. An adapter whose
  continuation has an effect the kept jobs read (it appends to a list they log) can show that
  effect earlier than Node would.
- A host awaitable settled by kept code itself (a host future a kept job resolves) is still a host
  completion: its waiter resumes after the ready kept jobs, where Node would run it among them.
- A host `async def` that only yields turns (`await asyncio.sleep(0)`) counts as a JS job, as a JS
  async function that awaits a settled value; one that waited on any future counts as a host
  completion from then on.
Proven on `tests/fixtures/host_loop/` (`tests/j103_ux3.rs`: 7 handlers against Node line by line,
and `checks.py`: a timer beside a `sleep(0)` poller, a pipe reader, a thread hand-off, an executor
answer, `asyncio.timeout`, three signals and a `call_later` context, each before, during and after
kept work; the loop's attributes; a cancelled step; the state's lifetime; pure and mypyc).

**Python 3.11 (J103-UX3, review 2 M1).** Mixed mode starts a kept call at its call, for which it
used `asyncio.eager_task_factory` (3.12+); on 3.11 a boundary raised `AttributeError`.
`_js_eager_factory()` answers asyncio's factory from 3.12 and `_js_eager_311` on 3.11: asyncio's own
Python task (`asyncio.tasks._PyTask`), made without the `call_soon` of its `__init__`, its first
step run at the call as the current task and in its own context. A host adapter that starts tasks
for kept code takes the factory from the runtime (`from __RUNTIME__ import _js_eager_factory`).

**A boundary that awaits what it hands on (J103-UX3, review 2 M2).** In a host file with an
`[[async_kept]]` row, an erased `await f(...)` where `f` is a VALUE (a Promise-callable parameter,
a field, a local, an element, a call's answer; not a module function, an import, an adapter or a
class's method) is emitted as `_js_cross(f(...))` in a boundary and `_js_erased(f(...))` anywhere
else. `_js_cross` passes a plain value (the erased protocol: the caller handed a sync `def`) and
runs a coroutine to its end by one more crossing (the caller handed an `async def`, as the kept
chain the boundary serves needs); `_js_erased` passes a plain value and refuses a coroutine, closed
first: `ts2py: awaiting what an async def answers in a function no host row keeps is outside the
subset (an erased function cannot wait: name it in an [[async_kept]] row, or its caller in an
[[async_boundary]] row)`. Before, the coroutine flowed on as the value. A host file that keeps
nothing emits the bare call as before (no cost).

**What a kept call leaves behind (J103-UX3, review 2 M4).** A task still running when the kept call
settles is cancelled and the boundary refuses (`ts2py: a kept call that leaves work running ...`),
with one exception: a HOST's coroutine (a timer, a read) observed only as a member of combinators
that have all settled and with no `.then` on it. No generated code runs when such a task settles
and its rejection is handled, so dropping it shows nothing a JS program can see: the timeout idiom
`await Promise.race([work(), wait(ms)])` answers as Node, as does a `Promise.all` that rejects
beside a timer. The adapter's coroutine is CANCELLED there (its `finally` runs); on Node it runs to
its end unobserved. A promise `const` a throw leaves PENDING is watched under a boundary: fulfilled
later it is harmless (Node answers the same), rejected before the kept call settles the boundary
raises the rejected-promise sentence of (3), still running when the kept call settles it is work
left running. On a host's loop no boundary reads the watch, so it is refused at the throw: `ts2py:
a throw that leaves a promise held in a const pending with nobody observing it, on a host's event
loop, is outside the subset (should it reject, Node reports the rejection and exits, and no
boundary is there to refuse it then)`. Proven on `tests/fixtures/left_running/` (10 cases, one
process each, Node's exit codes pinned; pure and mypyc).

**A sync wrapper called on a running loop's thread (J103-UX3, review 2 minor).** The kept body
runs on a worker thread and the caller blocks (above). A body that hands work to the BLOCKED loop
(`asyncio.run_coroutine_threadsafe(..., that_loop)`) can never get it. The blocked caller looks
every 0.25 s: when its own loop holds a hand-off from another thread that arrived after the block
began and the private loop has nothing it could do by itself (nothing ready, no timer, no
descriptor watched, none of its `run_in_executor` jobs in flight) for `_JS_RUN_SYNC_STALL[0]`
seconds (10; a host may set it), the kept tasks are cancelled and the call raises `TypeError("ts2py:
a sync wrapper called on the thread of a running event loop, whose kept body waits on work handed
to that loop, is outside the subset (the loop cannot run until the wrapper answers: call the
wrapper from another thread, as asyncio.to_thread does)")`. Both loops are only read. Not seen: a
host loop that is not asyncio's own (no ready queue to read), and a body that waits on a thread it
started by any means other than its loop's `run_in_executor` while another thread hands the host
loop something unrelated (refused after the same bound though it would have answered).

### Host callbacks (J103-UM3)

The third crossing, beside kept functions and boundaries: an async function the HOST calls and
awaits on its own event loop, as a protocol server's SDK runs a request handler while it keeps
reading and serving the connection. The host provides a registration function (an adapter row of
kind `function`, not `promise = true`); an `[[async_callback]]` row names the parameter that takes
the callback:

```toml
[[adapter]]
module = "src/io.ts"
name = "onRequest"
py_name = "on_request"
kind = "function"
why = "the host's registration function"

[[async_callback]]
module = "src/io.ts"      # the registration adapter's row
name = "onRequest"
param = 2                 # 0-based: onRequest(host, name, handler)
why = "the host awaits the handler on its own loop while it serves other requests"

[[adapter]]               # the host's loop-bound call: a kept adapter
module = "src/io.ts"
name = "createMessage"
py_name = "create_message"   # `async def create_message(...)` in the adapter module
kind = "function"
promise = true
why = "a request to the client, answered on the host's own loop"

[[async_kept]]
module = "src/io.ts"
name = "createMessage"
why = "it needs the host's loop and session"
```

| TypeScript | Python |
|---|---|
| `onRequest(host, 'propose', async (req: Req) => { ... })` in a function body (sync, erased, a boundary or kept) | `async def _js_fnN(req=_JS_UNDEFINED, *_js_extra):` before the statement, then `on_request(host, "propose", _js_fnN)`: handed over unstarted; the host calls it and awaits it on its own loop |
| `onRequest(host, 'status', status)`, `status` a kept function | `on_request(host, "status", _status)` (the one place a kept function is a value) |
| `const sample = async (system, user) => await createMessage(host, system, user)` in a function of a module that imports a registration adapter | a nested `async def sample(...)`, read only as a host callback, the callee of `await`, or a Promise-callable argument of a kept call in a kept body |
| inside a callback (a kept body that runs work at once): `await k(...)`, `await createMessage(...)`, `await sampler(...)` | `(await _js_await(_js_start(k(...))))`, the same for a kept adapter, `(await _js_await(_js_started(sampler(...))))`: real awaits on the caller's loop, one loop turn per JS job (UM2's model); no `_js_run_sync`, no worker thread |

**The kept chain.** Every async function a callback awaits that itself awaits must be kept (UM2's
`await of an erased async call in a kept function that runs work at once ...` names it), and so
must every function down to the await of the loop-bound adapter: an erased function cannot await
it (UM1's `await of a kept async function in an erased function ...`). A kept function that
awaits a call through a Promise-callable binding (`await sampler(a, b)`, `sampler` a parameter
typed `(a: string, b: string) => Promise<T>`) awaits it for real and runs work at once: the
binding may hold an `async def` (the host's, or an arrow held for a callback), whose call is
started, or a boundary caller's plain Python function, whose answer is awaited one turn. A kept
function hands such a binding on only to a kept call (either branch of a conditional counts:
`render(req, declared(host) ? sample : null)`); handing it to anything else (an erased function, a
constructor) or storing it in a member is refused, since that code would call it without awaiting
the coroutine.

Proven on `tests/fixtures/async_callback/` (`tests/j103_um3.rs`): a sync exported `buildServer`
holds `sample` (awaiting the host's `createMessage`) and registers a prompt handler that awaits the
kept `render`, which hands `sample` to the kept `draft`, which awaits it; and a kept `status` as a
second handler. Node, pure Python and a mypyc build log the same effects in the same order over 6
host scenarios (a second request served to its end while the first waits on its sampling request;
an empty answer, a refusal by the client and an error thrown by the handler crossing back to the
host with message and class; sampling not declared; two requests interleaving turn by turn), plus a
boundary handing a caller's sampler into a kept function. Python alone (`checks.py`): the host's
loop-bound call ran on the host's loop in its thread; the host cancelling a handler mid-await ends
it cancelled (a compiled `catch` does not take `CancelledError`, `finally` runs, the pending request
is cancelled, no task left); the error the host sees is the object raised; `buildServer` answers
at once inside a running loop; no public name is a coroutine function; no thread, asyncio report
or never-awaited coroutine left.

Refused, one sentence each (`unsupported <construct>: <snippet>`; the host-file ones are the file's
own errors):

| Refused | Sentence |
|---|---|
| an async arrow handed to a registration adapter at a parameter no row names | `async arrow function handed to a registration adapter at a parameter no async_callback row names` |
| a host callback inside a callback argument (a `.map` arrow, say), where it cannot be defined before its statement | `host callback inside a callback argument or outside a function (register it in a function body)` (a module-level registration is refused as a `top-level statement`) |
| a callback parameter handed anything else: a sync arrow, an erased async function, an alias | `host callback that is not an async arrow, an async arrow held in a const or a kept async function (the host awaits what it is handed)` |
| an async arrow held for a callback read anywhere else (aliased, handed to an erased function) | `async arrow held for a host callback read anywhere but as a host callback, the callee of await or a Promise-callable argument of a kept call in a kept body` |
| a kept body handing a Promise-callable binding to anything but a kept call, or storing it in a member | `Promise-callable binding handed on from a kept function to anything but a kept call (an erased callee would call it without awaiting the coroutine)` |
| a callback awaiting an erased async function that awaits (the chain not marked kept) | UM2's `await of an erased async call in a kept function that runs work at once (... give it an async_kept row)` |
| an erased function awaiting the loop-bound adapter | UM1's `await of a kept async function in an erased function (give the caller an async_kept or an async_boundary row)` |
| host file: a row with no why; a parameter named twice; a row on a `promise = true` adapter; a row naming no `function` adapter row | `async_callback <name> of <module> (param <n>): no why`, `...: declared twice`, `...: a registration adapter answers no promise (its row says promise = true)`, `...: names no adapter row of kind function (a registration adapter is a function the host provides)` |

Not in the subset: a registration METHOD (`server.setRequestHandler(...)`; rows name adapter
functions, so a host puts its SDK's registration and loop-bound calls behind function adapters of
an uncompiled module). A registration through a `node:` namespace import (`sdk.onRequest(...)`)
is accepted like an imported name. Kept methods, and a Promise-callable a kept body hands to a
constructor, are J103-UM4's (*Kept methods*, below).

**Residual, by design.** (1) How a host starts a handler is the host's: Node's SDK calls it at once
(it runs to its first `await` where the request arrives); an asyncio or anyio host usually starts
it as a task a turn later. The fixture's Python host starts it as an eager task to compare turn by
turn; a real SDK's order against its own work is not the compiler's. (2) A Python host can cancel
a handler (`CancelledError` crosses the kept chain; `catch` does not take it, `finally` runs);
Node cannot cancel a running async function, so there is nothing to compare. (3) mypyc 2.4.1's
compiled coroutines warn that the (type, exc, tb) signature of `throw()` is deprecated when a
cancellation passes through them (a `DeprecationWarning`, not a change in what runs).

### Kept methods (J103-UM4)

A row may name an instance method, `Class.method`: an `async` method of a top-level class of the
module, or of an adapter class row (below). A kept method is an `async def` whose every `await` is
a real one (`(await _js_await(...))`, UM2's model: a kept method always counts as running work at
once); a boundary method is a `def` whose `await` of a kept function or method is
`_js_run_sync(...)`, as a boundary function's.

```toml
[[async_kept]]
module = "src/draft.ts"
name = "SamplingLink.askNow"     # Class.method
why = "awaits the sampler it holds, on the host's loop"

[[async_boundary]]
module = "src/draft.ts"
name = "SamplingDrafter.ask"     # the exported class's public method stays a sync def
why = "the sync API's entry into the kept link"
```

**No Python public name becomes async** (owner ruling 2026-12-12, mixed mode 2). A kept row is
accepted on a method of a class that is not exported, or on a method the class declares
`private` (the repo's convention: `client.ts`'s `private post`), whose Python name is then
`_js_kept_<name>` (a leading underscore, so not public, and not a name TypeScript code can
spell). A public method of an exported class is kept under the same private name when its row
says what the public name is (`public`, J103-UM5: *Kept exports*); without `public` it is
refused. The hand-written shape below, a private kept method holding the body and the public
method a boundary that awaits it, is what `public = "boundary"` generates:

```ts
export class Counter {
  async run(turns: number): Promise<number> {      // [[async_boundary]] Counter.run: def run(...)
    return await this.spin(turns);                  //   return _js_run_sync(self._js_kept_spin(turns))
  }
  private async spin(turns: number): Promise<number> { ... }   // [[async_kept]] Counter.spin
}
```

**Which class answers a call.** A call `x.m(...)` is a kept call when every implementation of `m`
that may answer it is kept, and plain when none is:

- on `this`: the class being lowered and its subclasses in the compile set;
- on a receiver whose declared type is one or more nominal classes (a class with a `private` or
  `#` member: TypeScript matches it by name, J103-U5): those classes and their subclasses;
- on any other receiver (an interface, a union, an object type, anything undeclared): every class
  of the call that declares `m` (TypeScript is structural: any of them may be the receiver),
  except one that declares it `private`, plus every adapter class row that lists `m`.

Each such class answers with its own `m` or the nearest base's. When some are kept and others are
not, the call is refused: the receiver's class decides at run time whether Python would get a
coroutine or a value. A kept method's caller follows UM1's colouring: only a kept or boundary body
may await it, and a kept body awaits it as a task started at the call (`_js_start`), as JS runs an
async method to its first `await` at the call.

**A subclass hand-written in Python** is invisible to the compiler: the rule above sees only the
compile set and the host file. A porter who subclasses a compiled class in Python, or implements
one of its interfaces there, and passes the object into compiled code must make the override match
the method's mode: an `async def` when the method is kept (every class of the call keeps it), a
`def` otherwise; and, for a hand-written class the compiled code calls through an interface, declare
it as an adapter class row listing the method, with an `[[async_kept]]` row `Class.method` when it
is an `async def`, so the dispatch counts it.

**Adapter class methods.** `[[async_kept]] name = "Client.complete"` on an adapter class row (kind
`class` or `imported-class`) needs the row to list the method and the adapter module's class to
define `async def complete(`; an adapter cannot be a boundary.

**A Promise-callable held by a constructor.** A kept body (a kept function or method, or a host
callback) may hand a Promise-callable binding to the constructor of a class that stores it,
`this.f = p` at the top level of the constructor (`p` a parameter typed as a function answering a
`Promise`), when the class has a kept method. The field `f` is then *held*: it may be read only as
`this.f` inside that class's kept methods, where `await this.f(...)` is
`(await _js_await(_js_started(self.f(...))))` as for a binding (UM3-4). Any other read of a field
of that name in the call (outside the kept methods, on another receiver, in a sync method) is
refused: there it would be called without awaiting the coroutine. Declare the field and assign it:
a TypeScript parameter property (`constructor(readonly send: Sampler)`) is not lowered as a field
(`this.send for a member the class does not declare`).

A read the compiler cannot see is refused at run time (J103-UX, F1): the holder class lists its
held fields (`_js_held`), and a read of one through `_js_get` (a helper's `(o as Record<string,
unknown>)[key]`, a computed key, `Object.entries` or a spread over the instance) raises
`ts2py: reading 'f' of <Class>, a member holding a Promise-callable binding for its kept methods,
anywhere but in those kept methods is outside the subset`, where Node answers the function.
`Object.keys` still answers the field's name, as Node does. And `await` in a kept body that runs
work at once (`_js_await`), like a combinator's member (`_js_promise`), starts a coroutine it is
handed: the call of an `async def` reached through a value the compiler could not type (a field
typed `unknown`, cast at the call) answers its value, as JS's promise does, never the coroutine
object.

Proven on `tests/fixtures/async_methods/` (`tests/j103_um4.rs`), shaped like the MCP
prompt-sampling chain: a registration adapter -> a host callback -> the kept `render`, which hands
the sampler to `new SamplingLink(sampler)` -> the walk's call through the `Asker` interface,
`d.askNow(...)` -> the kept method awaiting the held sampler, which awaits the host's
`createMessage` on the host's loop. Beside it: a second link whose kept method awaits an adapter
class's kept method; a non-answering link ending the walk; an `Error` subclass overriding an
erased base method with a kept one (nominal receiver); an exported class whose public method is a
boundary over a link; an exported class with a private kept method and a public boundary method.
Node, pure Python and a mypyc build log the same lines over 10 host scenarios and 3 sync-API
lines. Python alone (`checks.py`): the sampler ran on the host's loop in its thread, through the
interface call and directly; the host cancelling a handler mid-await through the method and the
interface call ends it cancelled with nothing left; an error a kept method raises and one an
adapter class's kept method raises cross as themselves (class and `instanceof`); no public name of
the module and no public method of an exported class is a coroutine function; the boundary methods
work with no loop running and inside one; no thread, asyncio report or never-awaited coroutine
left. Under mypyc the classes stay `native_class=False` (every class ts2py emits is; it emits no
trait), and a kept method compiles to a compiled coroutine method (`askNow__SamplingLink_obj`).

Refused, one sentence each:

| Refused | Sentence |
|---|---|
| a call whose possible receivers' classes keep `m` and do not | `call of async method .<m> that some classes keep and others do not (any of them may be the receiver here: give every implementation an async_kept row, or none)` |
| the same where an adapter class answers with no kept row | `call of method .<m> that an adapter class answers with no async_kept row while another class keeps it (its Python method is a def: give it the row, and an async def in the adapter module)` |
| a held field read anywhere but `this.f` in the holder's kept methods | `member holding a Promise-callable binding for a class's kept methods read anywhere but in those kept methods (elsewhere it would be called without awaiting the coroutine)` |
| a row naming no method of a top-level class of the module | `async_kept row naming no method of a top-level class of the module: <Class.m>` (`async_boundary ...`) |
| a row on a static method, an accessor or a constructor | `async_kept row for a static method, an accessor or a constructor (rows name instance methods)` |
| a row on a method that is not `async` | `async_kept row for a method that is not async in TypeScript` |
| a kept row on a method whose name a builtin method shares (`get`, `map`, ...) | `async_kept row for a method whose name a builtin method shares (a call on a receiver the compiler cannot type may be either: rename it)` |
| a kept row on a public method of an exported class that does not say what its public name is | J103-UM5's sentence (*Kept exports*) |
| a kept method that awaits nothing kept; a boundary method that crosses into nothing | `async_kept row for a method that needs no event loop`, `async_boundary row for a method that awaits no kept function or method` |
| host file: a boundary row on an adapter class method; a kept row on a method the class row does not list, or that the adapter module's class does not define as `async def` | `async_boundary <Class.m> of <module>: an adapter cannot be a boundary`, `...: its adapter class row lists no method <m>`, `...: the adapter module's class <Py> defines no async def <m>(...)` |

A kept method read as a value (`const t = this.f`, `x.m` not called) is R1's `async member read as
a value`; awaiting one from an erased function is UM1's sentence.

**Not in the subset.** A kept static method, accessor or constructor. A held field assigned
anywhere but the constructor's top level from a parameter. (A kept function or method of another
module is J103-UM5's: *Kept exports*, next.)

### Kept exports (J103-UM5, owner ruling 2026-12-13)

**A kept body may be exported: it lives under a private Python name, and its row says what the
Python public name is.** An `[[async_kept]]` row may name an EXPORTED top-level `async function`,
or a public method of an exported class, when it carries `public`:

```toml
[[async_kept]]
module = "src/drafter.ts"
name = "draft"                   # export async function draft(...)
public = "boundary"              # Python: async def _js_kept_draft(...), and a sync def draft(...)
why = "the walk awaits each drafter on the caller's loop"

[[async_kept]]
module = "src/drafter.ts"
name = "SamplingDrafter.ask"     # a public method of an exported class
public = "boundary"              # async def _js_kept_ask(self, ...), and a sync def ask(self, ...)
why = "awaits the sampler it holds"

[[async_kept]]
module = "src/render.ts"
name = "status"
public = "none"                  # async def _js_kept_status(...) alone: Python has no `status`
why = "only kept code awaits it"
```

- **The private name: `_js_kept_<name>`**, `<name>` the Python name the function or method would
  have had (`renderAll` -> `_js_kept_render_all`). ONE convention for functions and methods, the
  one J103-UM4 gave `private` kept methods. It starts with an underscore, so it is no public name
  (never in `__all__`, skipped by `from m import *`), and with `_js_`, a prefix no TypeScript
  identifier of the subset maps to, so it cannot collide with a compiled name and a reader sees
  at once whose it is. The TypeScript export keeps its name on Node.
- **`public = "boundary"`**: the compiler generates, right after the kept body, a sync `def` under
  the public name with the same parameters (a default or an optional one is handed on as the
  caller left it), whose body is `return _js_run_sync(_js_kept_<name>(...))`. It is the public
  name `__all__` lists. It answers what the kept body answers and raises what it raises, the very
  object, with no loop running and inside a running loop (`_js_run_sync`, *Kept async functions
  and boundaries*); a Python caller's plain function or `async def` both work as a
  Promise-callable argument.
- **`public = "none"`**: no public name is emitted (the name is not in `__all__`); only kept code
  of the call, and a module importing the private name by hand, reach the body.
- **The public Python name is sync by ruling.** Python callers write `draft(...)` where
  TypeScript writes `await draft(...)`. A caller already on an event loop that must not block it
  awaits the private kept body from its own `async def` (as the generated host callbacks do).
- **Across modules.** `import { draft } from './drafter.js'` of a kept export imports the private
  name (`from .drafter import _js_kept_draft`; a renamed import, `render as renderSkillPropose`,
  is `_js_kept_render as _js_kept_render_skill_propose`), and `await draft(...)` is a real await
  in a kept function, a kept method or a host callback (so a host callback awaiting another
  module's kept export runs the whole chain on the host's loop), and `_js_run_sync(...)` in a
  boundary. A kept body that awaits an imported kept export, and every exported kept function,
  counts as running work at once (UM2's model). An erased function awaiting one is refused with
  UM1's sentence naming the module; a plain call is UM1's refusal; the name read as a value is
  R1's. A kept export is imported from the module that declares it: a re-export (`export { draft
  } from`, or an `export { draft }` list over the import) is refused, since it would publish the
  private body.
- **A kept public method** is called through the runtime's `_js_invoke_kept(receiver, "m", ...)`
  from kept code whenever some class of the call keeps a method `m` under the private name: the
  class nearest the receiver's own that defines `_js_kept_m` or `m` answers (the private body
  first; else the method under its public name: a non-exported class's kept method, or a
  hand-written Python subclass's override, whose plain answer is awaited as JS awaits a value
  that is no promise). The private name is no property of the object: `o['_js_kept_m']` through
  an untyped read is `undefined`, as on Node.
- **Across compile calls** (a host compiles its modules in several calls). The importing call does
  not hold the exporter's module, so the name reaches it through an adapter row (`promise = true`,
  its Python an `async def` in the adapter module that awaits the exporter's `_js_kept_<name>`),
  and the `[[async_kept]]` row it reads is the exporter's own: ONE host file serves every call,
  and a kept row's `module` matches an adapter row whose `module` ends with it at a path
  component (J103-UX3: `io.ts` names `src/io.ts`, not `src/radio.ts`; every row's `module` is
  matched so, `host::path_ends`). **A call that
  cannot see the row is refused, not guessed**: a function adapter whose Python is a top-level
  `async def` and that no `[[async_kept]]` row names is a host-file error (an erased call would
  drop its coroutine).

**Cost** (this machine, CPython 3.12.13, Node v26; ms per call, best of 7, on the fixture below;
pure / mypyc / Node's `await` of the same export):

| call | wrapper, no loop running | wrapper inside a running loop (worker thread) | wrapper called from a host callback | kept body awaited on the loop | kept body as a task | Node |
|---|---|---|---|---|---|---|
| `SamplingDrafter.ask` (one sampler call) | 0.1231 / 0.1228 | 0.1708 / 0.1676 | 0.1689 / 0.1696 | 0.0137 / 0.0137 | 0.0408 / 0.0407 | 0.000079 |
| `draft` (the walk, one drafter) | 0.1441 / 0.1399 | 0.1885 / 0.1888 | 0.1877 / 0.1871 | 0.0297 / 0.0290 | 0.0568 / 0.0555 | 0.000214 |
| `render` (three kept levels) | 0.1757 / 0.1693 | 0.2202 / 0.2184 | 0.2189 / 0.2159 | 0.0605 / 0.0588 | 0.0865 / 0.0868 | 0.000383 |

A wrapper costs one boundary crossing (about 0.11 ms with no loop, 0.16 ms on the worker-thread
path) over the kept body: call it once per entry, never in a loop. Called from a host callback (an
`async def` the host awaits) it blocks the host's loop while the chain runs on the worker's own
loop: it answers when the chain needs nothing of the host's loop, raises `RuntimeError` (`...
attached to a different loop`) when the chain awaits a future of the host's loop, and would wait
for ever on work only the blocked loop can do. A host callback ts2py generates never calls a
wrapper: it awaits the private kept body on the host's loop.

Proven on `tests/fixtures/async_exports/` (`tests/j103_um5.rs`), the MCP GetPrompt chain's shape
across its three modules: `server.ts` (registration and the handlers, host callbacks, as
`mcp/server.ts`) -> `render.ts` (the exported kept `render`, imported as `renderSkillPropose`,
and its kept approves, which hand the sampler to the drafters' constructors, as `skillpropose.ts`)
-> `drafter.ts` (the `Drafter` interface, `SamplingDrafter` holding the sampler, `EndpointDrafter`
over an adapter class's kept method, `HostAgentDrafter`, the sync `defaultChain`, the exported kept
walks `draft` and `improve`, as `skilldraft.ts`), every export exported as the real chain exports
it. Node, pure Python and a mypyc build log the same 20 lines: 12 host scenarios (sampling, an
empty answer, a refusal, the endpoint fallback, both unreachable, a draft failing the gate, a
tune, sampling not declared, list, an unknown action, an unknown prompt, three requests
interleaved turn by turn) and 8 lines of the PUBLIC sync names called as a Python caller calls
them where Node awaits them. Python alone (`checks.py`, 11 lines, the same on both builds): the
sampler ran on the host's loop in its thread, three modules down; the host cancelling the handler
mid-await ends it cancelled, `render`'s `finally` run, nothing left; errors cross the modules as
themselves; no public name of any module and no public method of any class is a coroutine
function (count 0), and `count` and `status` have no public name; each wrapper answers as its kept
body, value and error (the very object, no `__context__`), with no loop and inside one, with a
plain or an `async def` sampler; a wrapper called from a host callback; hand-written Python
subclasses (a sync override of the public name, an `async def` override of the private body, an
object of no compiled class refused); no thread, asyncio report or never-awaited coroutine left.
The reviewer's escape class (J103-UR F1) is probed across the module boundary by
`escapes_across_the_module_boundary`: 11 cases, each refused at compile time, refused at run
time with its sentence, or answering as Node.

Refused, one sentence each:

| Refused | Sentence |
|---|---|
| a kept row on an exported function with no `public` | `async_kept row for an exported function with no public field (no Python public name becomes async: public = "boundary" keeps the name as a sync def over the private kept body, public = "none" emits no public name)` |
| a kept row on a public method of an exported class with no `public` | `async_kept row for a public method of an exported class with no public field (no Python public name becomes async: public = "boundary" keeps the name as a sync def over the private kept body, public = "none" emits no public name)` |
| `public` on a function that is not exported; on a `private` method or a method of a class that is not exported | `async_kept row with a public field for a function that is not exported (it has no Python public name)`, `async_kept row with a public field for a method that is private or whose class is not exported (it has no Python public name)` |
| a kept row on a function, or a method of a class, exported through an `export { ... }` list | `async_kept row for a function or a class exported through an export list (export it where it is declared)` |
| `await` of another module's kept export in a function with neither row | `await of a kept async function of <module> in an erased function (give the caller an async_kept or an async_boundary row)` |
| a kept export re-exported (`export { k } from`, or `export { k }` over its import) | `re-export of a kept async function (a module that awaits it imports it from the module that declares it)` |
| an imported kept export called but not awaited; read as a value; handed to a host as its callback | UM1's `call of a kept async function anywhere but as the operand of await in a kept or boundary function`; R1's `async function used as a value (...)`; UM3's `host callback that is not an async arrow, ...` (wrap it in an async arrow) |
| host file: `public` not one of the two words; `public` on an `[[async_boundary]]` row; an `async def` function adapter no kept row names | `async_kept <name> of <module>: public must be "boundary" or "none", not "<word>"`, `async_boundary <name> of <module>: public is a field of async_kept rows (a boundary is the public sync name itself)`, `adapter <name> of <module>: the adapter module defines async def <py_name>(...) and no async_kept row names it (an erased call would drop its coroutine: give it the row, or for a kept export compiled in another call the exporter's row)` |

**Not in the subset.** A kept export as a host callback value (hand the host an async arrow that
awaits it). A class extending a compiled class of another module (`extends anything but an Error
class`), so a kept method is not overridden across modules. A namespace import of a module with a
kept export (`default or namespace import`).

## Refused (not exhaustive: anything unlisted above is refused)

Generator methods and arrows, `yield*`, a `yield` used as a value or inside a `try`, a generator
call anywhere but a for-of's iterable or an array spread (J89-4a lowers the rest), the async
forms *Async functions* refuses (J103-C1 lowers the rest), `this` outside a class body,
labelled statements / `break label` / `continue label`, any builtin or method not in the tables
above (`Object.create`, `Math.round`, `Math.log`, `Math.pow`, `s.trimEnd()`,
`Uint8Array.from`, `s.shift()`, ...; J89-2: `Math.log`, `Math.log1p` and `Math.pow` stay refused because
V8's last bit is not a function of the input across platforms, so a port of CPython's arithmetic
calls `pysem`'s adapters instead), `var`, nested `function` declarations, function expressions, an arrow inside a loop, an
arrow inside a callback lambda (J88-2 accepts one anywhere else), a callback that is neither an
inline arrow nor a module function or adapter named directly,
destructuring with defaults, rest elements, nesting or computed keys, rest parameters, optional
chaining other than one member read (J87-3), loose equality `==` other than against
`null`/`undefined`, `**` other than of two integer literals with an exact result (J87-3), `void`, `delete`, unary `+`, `++`/`--` anywhere but a C-style
`for` update on a local name (J89-2), typed arrays (`Float64Array`, `DataView`), compound assignment
other than `+=` `-=` `*=` on a local, `this.x` or a property of a local (J88-2), assignment inside an expression (other than a chain of `=`
between locals), assignment to a module-level name other than a module `let` from a module
function (J89-2), a module-level `let` without an initializer, the comma operator, `switch` fallthrough between non-empty cases, a
`break` that does not end its case, a `default` that is not the last case, `do-while`, a C-style
`for` whose init is not a `let` declaration or whose update is not an assignment (J87-3; J89-4a
lowers a `continue`), `for-in`, `for await`, a write to a regex's `lastIndex` (J89-4a: the subset
models none),
computed or integer-like object keys, getters/setters and methods in object literals, tagged
templates, non-finite number literals, regex flags other than `g` and `i` (J103-U6: `i` only on a
pattern whose every literal is ASCII, `re.ASCII` with `(?i)`; a character past U+007F, or an
`\x` / `\u` escape naming one, under `i` is refused: `regex flag i on a pattern that is not all
ASCII`), regex syntax whose meaning
differs between the engines (`\s` inside a class (J89-4a spells it out elsewhere), `\B`, named groups, backreferences, a lookbehind holding
anything but single-unit atoms, Annex B leniencies such as a bare `{`, `}` or `]` or an `\x`
/ `\u` without its digits, a quantified lookaround, a class escape as a range endpoint), regexes
JS itself rejects (a range out of order in UTF-16 code units such as `[😀-😂]`, `{3,2}`, a
quantifier with nothing to repeat, unbalanced parentheses), repeats the two engines run
differently (J103-UX3, review 2 M5; in a literal and in a `new RegExp` template alike: JS gives up
an iteration of a repeat that matched nothing once the least count is met and tries the group's next
way to match, `re` keeps it and stops, `'abcd'.replace(/(a*|b)+/, '<>')` is `<>cd` on Node and was
`<>bcd`; and JS clears the captures inside a repeated group at each iteration, `re` keeps them.
Refused: a group under a quantifier that is not an exact count, which can match the empty string
and is or holds a capture group: `regex capture group in a repeat that can match the empty string
...`; such a group with no capture in which an empty match is tried before a longer one, that is an
alternative that can be empty standing before one that can be more, or a lazy repeat that can take
nothing: `regex group under a quantifier that can match the empty string before something longer
...`; a capture group inside a group repeated more than once: `regex capture group inside a repeated
group ...`. Still accepted, the engines agreeing: `(?:a?)*b`, `(a*){2}`, `(a)+`, `(a|b)*c`,
`(?:x(a)?)?`, and a repeat whose only empty match comes last, `^(?: *(?:#[^\n]*)?(?:\n|$))*`),
regexes `re` cannot compile (a
repeat count above 65535, groups nested deeper than 64), `new RegExp` of anything but a
template literal whose substitutions are whole `{n}` repeat counts, the class members listed
under Classes, `enum`, `namespace`, imports that resolve to no compiled module and no adapter,
renamed re-exports (J103-U6 lowers a renamed import, `import { a as b }`, to
`from .m import a as b`, `b` in Python spelling, a class keeping its own), `s.matchAll(re)` anywhere
but a for-of's iterable or an array spread (J103-U6), a block binding that shadows an enclosing one, a local that
shadows a module-level name, and any global identifier other than `undefined`, `Infinity`,
`NaN` and the builtins in the tables above.

**A method read as a value (J86-R finding 3).** A member whose target is callable may only be
the callee of a direct call: `const f = a.get`, `a.get === a.get`, `[xs.push]`, `g(s.trim)`,
`xs['map']` and `this.m` are refused, `a.get(k)` and `this.m()` are not. In JS such a read is a
function (`this` lost on a later call, the same function on every read); in Python it was a fresh
bound method or `undefined`. On any receiver but `this` the NAME decides: a method of String,
Array, Map, Set, RegExp, Number, Function or `Object.prototype` (`JS_METHOD_NAMES` in
`src/lower.rs`, the whole prototype, not only the methods the call table lowers), or a method any
compiled or adapter class declares; on `this` the class's own method list decides exactly.

J87 (#316): **a data field named like a method is read as data where the receiver's declared type
says so.** When the receiver is a binding (a `const`/`let`, a parameter, a module `const`) whose
annotation is an object type literal, an interface or a type alias of either, declared in the
module, and that type declares the member as a property signature whose type is data (a
primitive, a literal, an array or tuple, an object type with no call signature, a `Record`/`Map`/
`Set`, or a union of those, never a function type), the read is `_js_get(o, "get")`. So
`const o: { get: number } = { get: 5 }; o.get` is `5` and `function f(x: Opts) { return x.map }`
with `interface Opts { map: string }` reads the field (`tests/types.rs`, pinned to Node). The
annotation only lifts the compile-time refusal: `_js_get` still raises at run time for a name that
is a method of the value's actual JS type (an array, a string, a `Map`, an instance), so a value
that is not what its annotation says (`any`, an adapter, `JSON.parse`) cannot read a method as
data. An untyped or `any` receiver, a method signature (`get(): number`), a function-typed field
(`get: () => number`) and a read through `as` stay refused. A computed key the compiler cannot see
is checked at run time (below).
J89-5: the annotating type may also be IMPORTED from a compiled module of the same call (`import {
type Pool } from './store.js'`, `import type { ... }`): it declares there what it declares in the
module that declares it. An annotated ARROW parameter (`(o: Omission) => o.count`) declares its
fields as a function parameter does (`tests/g3_store.rs`, `j89_5_*`, pinned to Node).
J89-5a: a method name that only a class NO EXPORT NAMES declares (queries.ts's `CountsView`) is a
method name in its own module only, as an `ImportedClass` adapter's is in a module that imports
it: there its calls dispatch (`_js_dispatch`) and a read of it as a value is refused; in the other
modules of the call a builtin call of that name is the builtin's helper (`m.get(k)` is
`_js_m_get`), which refuses an instance of the class at run time (`ts2py: .get() on _CountsView is
outside the subset`), and a property read of it is `_js_get`, which `_js_object_get` refuses on an
instance. Such a class reaches another module only as a value a function returned, so the other
modules never answer differently from Node: they answer as Node does or refuse. An exported
class's method names still reach every module (`tests/g3_store.rs`,
`j89_5a_a_private_class_keeps_its_method_names_in_its_module`, pinned to Node).
J103-U5: **the name decides only where the receiver could be what the refusal protects against.**
Five refinements lift the compile-time refusal; each read they allow is `_js_get` (or J103-U3's
`dict` read), which still refuses at run time a method of the value's actual JS type, so a value
that is not what its declaration says is refused, never answered differently.
(1) `index` / `input` of a binding proven what `exec` answers (the `match` fact: `None` or a match
array) is data. (2) `o["k"]`, a string literal key, on a receiver declared a string-keyed record
(`Record<string, T>`, an object type of string index signatures only, an alias or interface of
one; with `| null` / `| undefined`) or proven a plain object (`dict`, J103-U3) is data, unless `k`
is a name a plain object inherits (`Object.prototype`'s) or a function's (`apply`, `bind`,
`call`); `this`, a cast and an undeclared receiver stay refused. (3) A member the receiver's
DECLARED type makes data is data: J87's annotations, plus a class type (its data fields: a field
whose annotation is data or names a class, or whose initializer is a literal; never one a method or
accessor of it shares), and the declared type of an unannotated `const` / `let` (its initializer:
`new C(...)`, a call of a module-level function of the call with a declared return type, `a ?? b`
/ `a || b` of two declared values, `e!`, another declared binding), of each element of
`const [a, b] = f()` (a declared tuple), and of a call used as the receiver (`stat(p).present`).
A function with no declared return type, a method call's answer and a cast declare nothing.
(4) The method names of a compiled module's EXPORTED classes are method names, for a property
read, only in that module and in the modules that import it, directly or through other modules
of the call (type-only imports and re-exports too): J89-5a's rule widened to exported classes, so
a module joining the call no longer refuses reads in modules that cannot import its classes
(`docseams.ts`' `XmlElement.first` in `tokenledger.ts`). An instance can still reach such a module
as a value handed to it; there `_js_object_get` refuses the read (`ts2py: reading the method
'first' as a value is outside the subset`). Calls keep the whole call's names (their dispatch).
(5) The async-member set (SUBSET.md, *Async functions*): a call `r.m()` whose receiver is DECLARED
one or more classes (as in (3)), each a compiled class or a class adapter row's class (read from
the row's TypeScript module), each NOMINAL (a `private` / `protected` / `#` member, so TypeScript
lets only its own and its subclasses' instances stand there), each declaring `m` as its own sync
method (not `async`, not annotated as answering a `Promise`), and no class of the call or of those
modules extending one of them (by name, directly or not; any class whose base is not a plain name
counts as extending every class) declaring `m` async, is a sync call. CX-8 is the property half.
Pinned by `tests/j103_u5.rs` (each row's accepted form against Node, its refused twins, and the
run-time refusal where an instance arrives).

Some operations are checked at run time instead, because only the value can tell: each raises
a `TypeError` naming the subset rather than answering differently from JS. `.toUpperCase()` on a
non-ASCII string; `.replace` with a `$` in the replacement or a function; `.test` / `.exec` on a
`g` regex; a `new RegExp` repeat count that is not an integer in
0..65535; reading an `Object.prototype` name (`constructor`, `toString`, ...) that a plain
object or instance does not own (JS answers with an inherited function); assigning
`__proto__`; `Object.freeze` of anything but a class instance; `throw` of a value that is not an
Error; a method on a receiver of the wrong type (`ts2py: .<method>() on <type> is outside the
subset`); a computed key that names a method of the receiver's JS type (`xs[k]` with `k` equal
to `'push'`, a class method on an instance: `ts2py: reading the method '<k>' as a value is outside
the subset`).

## Known limits (documented, not refused)

- J86 removed the J85 limit that strings were indexed and split by code point: every position is
  now a UTF-16 code unit (Strings above).
- Iterating a `Map` or `Set` sees a snapshot: entries added during the loop are not visited. (J90-2:
  an entry DELETED before the loop reaches it is skipped, and a value set meanwhile is the one
  visited, as JS's iterator does; a key deleted and set again during the loop is visited at its old
  place, where JS visits it at the end.)
- J89-3: the general `.sort(compare)` (`_js_m_sort`) is CPython's `list.sort`, which orders an
  INCONSISTENT comparator (one a NaN makes so) differently from V8 (561 of 30,000 seeded sorts); the
  key sort above uses V8's own algorithm (`_js_v8_sort`) for that case.
- J89-3: a Float64Array longer than 2^26 elements is refused at run time (Node allocates one of
  10^10 lazily; Python would build the list).
- `JSON.stringify` on a cyclic structure raises `RecursionError` (JS raises `TypeError`).
