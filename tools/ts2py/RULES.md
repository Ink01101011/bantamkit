# ts2py rule ledger

Every lowering rule ts2py applies, the job that introduced it, and what each later job did to
it. `SUBSET.md` is the contract (each rule with the JS semantic it preserves); this file is the
count, the input to #315's "new versus reused compiler rules" and to the rollout estimate.

- **J85**: the #314 pilot, input `runtime-ts/src/workplan.ts`.
- **J86**: #315, input the fact-file codec (`runtime-ts/src/memory/pyyaml.ts` and
  `runtime-ts/src/memory/factfile.ts`).
- **J87-3**: #316 G1, input `runtime-ts/src/pricing.ts` and `runtime-ts/src/jobbudget.ts` (J87 rules
  below).

Status: **reused** (J86 compiled the codec with the J85 rule as it was), **extended** (J86 changed
or widened it; the J86 column says how), **new** (J86 added it).

## Summary (J86)

| | count |
|---|---|
| J85 rules | 59 |
| reused unchanged by J86 | 32 |
| extended by J86 | 27 |
| new in J86 | 44 |
| adapter entries (J86) | 4: 2 functions (`pyFloatRepr`, `pyStrip`), 2 classes (`TextDecoder.decode`, `Date` with 3 getters) |
| runtime support module-level names | J85 64, J86 139 (75 added; 14 J85 helpers changed, each only for value kinds J85 never produced or toward JS where J85 differed) |

Counted from the tables below. The runtime names were counted with
`grep -oE "^(def|class) [A-Za-z_0-9]+|^_JS[A-Z_0-9]* =" src/runtime.py` against the J85 file.

The workplan module J85 generated is byte-identical when compiled by J86's ts2py
(`runtime-py/src/bantamkit/_generated/workplan.py`); `_ts2py_runtime.py` was regenerated, and
`node tools/conformance/run.mjs --suite ts2py` (448 cases) and `--suite workplan` (294 cases)
pass with it.

## J85 rules

| # | Rule | J86 |
|---|---|---|
| 1 | `function f` -> `def _f` (private) | extended: default parameters; a body that can run off its end returns `undefined` |
| 2 | `export function f` -> `__all__` | reused |
| 3 | module-level `const f = () =>` -> `def` | extended: as rule 1 |
| 4 | module-level `const X = e` | reused |
| 5 | type-only syntax erased | reused |
| 6 | `const` / `let` declaration | reused |
| 7 | `x = e` statement | extended: `x` must be a local; one an enclosing function owns is `nonlocal` in a closure |
| 8 | `o.k = e` -> `_js_put` | extended: `o[k] = e`; class instances (attributes, frozen); `__proto__` refused at run time |
| 9 | `if / else if / else` | reused |
| 10 | `while` | reused |
| 11 | `for (const x of xs)` | reused |
| 12 | `for (const [i, x] of xs.entries())` | reused |
| 13 | `for (const [a, b] of xs)` | reused |
| 14 | unlabelled `break` / `continue` | extended: a `break` inside a switch case is accepted only as its last statement |
| 15 | `return` / bare `return` | reused |
| 16 | expression statement | reused |
| 17 | number literal | reused |
| 18 | string literal | extended: its edge units are tracked (for rules 19 and 35) |
| 19 | template literal | extended: a junction where two surrogate halves may meet is `_js_cat`; `String()` of a BigInt and of an instance (`toString`) |
| 20 | `true` / `false` / `null` / `undefined` | reused |
| 21 | array literal, spread | reused |
| 22 | object literal (static keys) | extended: object spread `{...x}` |
| 23 | `o.k` / `o[k]` -> `_js_get` | extended: a string indexed by UTF-16 unit; class instances; a match array's `index` / `input`; an inherited `Object.prototype` name raises |
| 24 | `.length` | reused |
| 25 | `.size` | reused |
| 26 | `typeof` | extended: `bigint` |
| 27 | `===` / `!==` | extended: BigInts by value; reused by `switch` with a lowered discriminant |
| 28 | `== null` / `!= null` | reused |
| 29 | `??` | reused |
| 30 | `\|\|` / `&&` | reused |
| 31 | `!` and conditions (ToBoolean) | extended: `0n` is falsy |
| 32 | `c ? a : b` | reused |
| 33 | `<` `<=` `>` `>=` | extended: a BigInt against a BigInt or a number, by exact value |
| 34 | `a - b`, unary `-` | extended: unary `-` of anything but a non-zero literal is `_js_neg` (`-0`, BigInt); `-` on two BigInts exact |
| 35 | `a + b` | extended: two BigInts exact; string junction rule (`_js_cat`) |
| 36 | call of a module function or local | extended: calling a class without `new` refused |
| 37 | `new Map` / `new Set` | extended: `new` of compiled classes, `Error`, `TypeError`, adapter classes, `RegExp` (new rules 3, 11, 13, 44) |
| 38 | regex literal (no flags) | extended: the `g` flag; `\xHH` / `\uHHHH`; fixed-width lookbehind |
| 39 | inline arrow callback -> `lambda` | extended: an array-pattern parameter |
| 40 | `as` / `!` / generics / `p?:` erased | reused |
| 41 | `Array.isArray` | reused |
| 42 | `Number.isInteger` | reused |
| 43 | `JSON.stringify` | reused |
| 44 | `Map` `has` / `get` / `set` | reused |
| 45 | `Set` `has` / `add` | reused |
| 46 | `.every` / `.some` | reused |
| 47 | `.find` | reused |
| 48 | `.map` | reused |
| 49 | `.push` | extended: a spread argument |
| 50 | `.slice` | extended: strings, by UTF-16 unit |
| 51 | `.join` | extended: two halves that meet form one character |
| 52 | `.sort` | reused |
| 53 | `.entries` | reused |
| 54 | `.includes` | extended: strings by UTF-16 unit |
| 55 | `.startsWith` | extended: by UTF-16 unit |
| 56 | `.split` | extended: by UTF-16 unit (`""` gives code units) |
| 57 | `re.test` | reused (a `g` regex raises: rule 38) |
| 58 | names (snake_case, keywords, builtin guard, collisions, reserved `_js`) | extended: classes keep their name; members their JS spelling; the builtin guard lists the names the J86 runtime calls |
| 59 | output (header, determinism, runtime inline or imported) | extended: imports from other compiled modules and the adapter module; several modules per run (`--out-dir`) |

## J86 rules (new)

| # | Rule | Pinned by |
|---|---|---|
| 1 | value import from a module compiled in the same run -> `from .m import a` | `codec.rs` imports test, codec round trip |
| 2 | import through the adapter seam; any other import a compile error naming it | `codec.rs` imports test |
| 3 | `new` of a global adapter class (`TextDecoder`, `Date`) | codec round trip (`TextDecoder`) |
| 4 | `export { a }` | codec round trip (`export { pyStrip }`) |
| 5 | `class C` -> `class C(_JsObject)` with `_js_own` / `_js_own_methods` | probe |
| 6 | class fields, initialised first, in order | probe |
| 7 | constructor -> `__init__` (extra arguments ignored) | probe |
| 8 | methods -> `def m(self, ...)` | probe |
| 9 | getters -> `@property` | probe (`size`) |
| 10 | `extends Error` -> `_JsError` (`message`, inherited `name`, `toString`) | probe, `throw_boom` |
| 11 | `new Error` / `new TypeError` | probe, probe2 |
| 12 | `this` / `this.x` / `this.m()` (declared members only) | probe; refusals |
| 13 | `new C(...)` of a compiled class | probe |
| 14 | `instanceof` | probe |
| 15 | method of a compiled class on another receiver -> `_js_invoke` | probe2 (`twice`), codec |
| 16 | a name a class shares with a builtin -> `_js_dispatch` | probe (`push`, `add`) |
| 17 | `Object.freeze(this)` | `frozen_write` |
| 18 | `throw` | `throw_boom`, codec errors |
| 19 | `switch` -> if-chain over `===` | probe (`kind`); refusals |
| 20 | `for (;;)` | probe (`scan`) |
| 21 | `+=` / `-=` / `*=` on a local or `this.x` | probe |
| 22 | `a = b = e` | probe |
| 23 | `const f = () => ...` in a function -> nested `def` + `nonlocal` | probe (`skip`); refusal inside a loop |
| 24 | default parameters | probe (`start = 10`, `times = 1`) |
| 25 | `const [a, , b] = e` | probe |
| 26 | `[a, b] = e` | probe |
| 27 | `const { a } = e` | probe |
| 28 | `*`, `/`, `%` as JS (`-0`, Infinity, NaN, sign of `%`) | probe |
| 29 | BigInt: literal, `BigInt()`, arithmetic, comparison | probe, `mix_big_int`, `bigint_differences_compose_like_node` |
| 30 | `Infinity`, `NaN` | probe2 |
| 31 | `in` | probe |
| 32 | `Object.prototype`, `Object.getPrototypeOf` | probe |
| 33 | `Object.keys`, `Object.entries` | probe, probe2 |
| 34 | `Math.floor` / `abs` / `max` / `min` | probe, probe2 |
| 35 | `Number()`, `Number.isNaN`, `String()`, `parseInt` | probe |
| 36 | `String.fromCodePoint`, `.codePointAt` (UTF-16) | probe |
| 37 | `.indexOf`, `.lastIndexOf` (UTF-16) | probe |
| 38 | `.padStart`, `.padEnd`, `.repeat` | probe |
| 39 | `.toLowerCase`, `.toUpperCase` (ASCII; non-ASCII raises) | probe |
| 40 | `.replace` (string, regex, `g`) | probe |
| 41 | `.exec` (match array) | probe |
| 42 | `.toString(radix)` | probe |
| 43 | `.reverse`, `.pop`, `.filter` | probe2 |
| 44 | `new RegExp(`...${n}...`)` with whole-count substitutions | probe; refusal |

"probe" and "probe2" are `tests/fixtures/j86_probe.ts`, run by `tests/codec.rs`
(`j86_semantics_match_node`); every expected value there is Node's output for the same file.
"codec round trip" is `codec_compiles_and_round_trips_like_node`, which compiles the real
`pyyaml.ts` and `factfile.ts`. Two runtime mutations were checked to turn the probe test red
(Python's `%` in `_js_mod`; code-point indexing in `_js_get`).

## J87 rules (#316: type-directed lowering)

No J85 or J86 rule changed what it answers; J87 adds proofs and, under them, cheaper lowerings of
existing rules (SUBSET.md, *Types*). `tests/types.rs` pins each one taken and not taken, against
Node. The 14 runtime names added (`_js_is_double`, `_js_str_len`, `_js_str_at`, `_js_list_at`,
`_js_units_at`, `_js_units_index_of`, `_js_units_slice`, `_js_str_includes`,
`_js_str_starts_with`, `_js_str_index_of`, `_js_str_slice`, `_js_list_join`, `_js_re_exec`,
`_js_re_replace`) each return what the general helper returns for a proven receiver; no existing
helper changed.

| # | Rule | Where |
|---|---|---|
| J87-1 | facts by greatest fixpoint: re-lower until a round observes what it assumed (64-round cap) | `lib.rs`, `types.rs` |
| J87-2 | a binding's facts: the meet of every value bound to it, flags only | `lower.rs` `bind` |
| J87-3 | a function's return facts: the meet of its returns (falling off the end counts unless the end is unreachable) | `function_body`, `types::completes` |
| J87-4 | typed body for guardable parameter annotations; guarded entry when exported, read as a value or called unproven | `module_function`, `module_call` |
| J87-5 | fresh tuples: an array literal, or a return every path of which is one; a literal index of one | `array`, `computed member` |
| J87-6 | frozen module constants (array: destructuring `for-of` only; object: member reads only) | `global_read`, `member_object`, `for_of` |
| J87-7 | held `const`: read only by a literal index, a nullish or a truthiness test (`peek`) | `resolve`, `peek` |
| J87-8 | nullability ("X or undefined", `null`, `undefined`, match arrays) and narrowing of `const` bindings | `narrowings`, `block`, `if` |
| J87-9 | hoisted UTF-16 view of a never-reassigned `str` binding | `units_of`, `hoist_line` |
| J87-10 | proven-receiver fast paths: `===` of two bools, `.length`, index, `push`, `includes`, `startsWith`, `indexOf`, `slice`, `join`, `test`, `exec`, `replace`, truthiness | `fast_method`, member arms, `truthy` |
| J87-11 | direct unpack of a fresh tuple / a frozen row of exactly the pattern's length | `destructured`, `for_of` |
| J87-12 | a data field named like a method is read as data where the declared type says so (J86-R finding 3 carried) | `declared_data`, `types::TypeDecls` |
| J87-13 | a refusal in a function lowered twice (typed and untyped) is reported once | `lib.rs` |

## J87-3 rules (#316 G1: `pricing`, `jobbudget`)

Census estimate for G1 (`node tools/ts2py-bantamkit/census.mjs`, `docs/roadmap-1.0.0.md`, #315): 5 new
syntax kinds, 5 new builtin calls, 3 Node adapters, 9-11 rules. Rerun on the sources J87-3
compiled (`jobbudget.ts` grew in J87-1F): 560 lines, 5 kinds, 6 calls, 3 adapters, 10-12 rules.
Actual: **11 new rules, 6 extended, the rest reused unchanged; 9 adapter rows** (the census counts
only Node builtins: it reads an import of an uncompiled `src` module as user code, and four were).

| # | Rule | Status | Pinned by (`tests/`) |
|---|---|---|---|
| G1-1 | `a ** b` of two non-negative integer literals with an exact result at most 2^53, folded; any other `**` refused | new | `g1.rs` probe; `refusals.rs` (`a ** 2`, `2 ** 54`, `4 ** 0.5`) |
| G1-2 | `Number.MAX_SAFE_INTEGER` -> `9007199254740991` | new | `g1.rs` probe |
| G1-3 | `o?.k` / `o?.[k]`, one optional member read -> `_js_opt_get` | new | `g1.rs` probe; `refusals.rs` (`a?.b.c`, `a?.b?.c`, `a?.()`) |
| G1-4 | `try` / `catch` -> `except Exception` + `_js_catch` (what JS could throw only), handler after the statement | new | `g1.rs` probe and fs-error test; `refusals.rs` (`finally`) |
| G1-5 | a `catch` binding: rethrow only (`throw e` -> `raise` of the caught object) | new | `g1.rs` (`caught`); `refusals.rs` (`String(e)`) |
| G1-6 | C-style `for (let ...; test; assignment)` -> init / `while` / body / update; `continue` refused | extended (J86 rule 20, `for (;;)`) | `g1.rs` probe (`countDown`); `refusals.rs` (`continue`, a non-`let` init) |
| G1-7 | `JSON.parse(text)` -> `_js_json_parse` | new | `g1.rs` probe (numbers, a repeated key, `__proto__`, seven malformed texts) |
| G1-8 | `Number.isFinite` -> `_js_number_is_finite` | new | `g1.rs` probe |
| G1-9 | `Math.trunc` -> `_js_trunc` | new | `g1.rs` probe (`-0`, NaN, a string) |
| G1-10 | `.splice` -> `_js_m_splice` | new | `g1.rs` probe (four shapes) |
| G1-11 | `.reduce` -> `_js_m_reduce` | new | `g1.rs` probe (with and without an initial value; the empty TypeError caught) |
| G1-12 | `Math.max` / `Math.min` with a spread argument proven a list | extended (J86 rule 34) | `g1.rs` probe; `refusals.rs` (`...x` of `any`) |
| G1-13 | `.sort(<adapter function>)` | extended (J85 rule 52) | `g1.rs` real modules (`sortedByCodePoint`, the astral offender) |
| G1-14 | `class E extends <adapter Error class>` (and a class declared above extending one) | extended (J86 rule 10) | `g1.rs` real modules (`PriceTableError`); `refusals.rs` (`extends A`) |
| G1-15 | `node:` specifiers looked up in the adapter table | extended (J86 rule 2) | `g1.rs` (fs errors, real modules) |
| G1-16 | `process.env[k]` / `process.env.K`, a read -> the `process_env` adapter | new | `g1.rs` real modules; `refusals.rs` (`process.argv`) |
| G1-17 | a call proves what its body's returns prove; the J85 `: boolean` annotation rule (`bool_fns`) dropped | extended (J85 rule 36) | `types.rs` (`a_boolean_return_annotation_is_not_proof`) |
| G1-18 | `Object.hasOwn(o, k)` -> `_js_object_has_own`, `Object.fromEntries(entries)` -> `_js_object_from_entries` (J87-3F: `pricing.ts`'s own-key model lookup and rates build) | new | `g1.rs` (`own_key_builtins_answer_like_node`: `__proto__` own, five inherited names not, arrays / strings / a number, `null` thrown, a repeated key, an integer-like key, a missing value) |

Every other construct the two modules use was lowered by an earlier rule unchanged (template
literals with and without substitutions, BigInt arithmetic and `BigInt()`, `in`, object spread,
`Object.keys`, `.filter` / `.map` / `.some` / `.includes` / `.padStart` / `.slice` / `.join`,
`throw` of a compiled Error class, typed bodies and guarded entries). Runtime names added (11):
`_js_number_is_finite`, `_js_trunc`, `_js_m_splice`, `_js_m_reduce`, `_js_opt_get`,
`_js_json_number`, `_JsJsonParseError`, `_js_json_reject_constant`, `_js_json_parse`, `_js_catch`,
`_js_py_value` (the last is for shims, not generated code: Node's `fromJs` lift). No existing
helper changed. Generated: `pricing.py` 340 lines, `jobbudget.py` 179 (519, against the census's
320-386: J87-2's typed bodies and guarded entries write five functions twice).

## J88-2 rules (#316 G2: `eventlog`, `tokenledger`, `storage/logsegment`)

Census estimate for the three modules (J88-1, `node tools/ts2py-bantamkit/census.mjs` restricted to them):
1,208 lines, 2 new syntax kinds, 11 new builtin calls, 22 Node adapters, 11-14 rules. Actual:
**16 new rules, 9 extended; 37 new adapter rows, 3 extended.** The census undercounts for the
reason J87-3 gave (an import of an uncompiled `src` module, here `pyfs`, `store` and `lock`, reads
as user code: 15 of the 37 rows) and because it counts a construct once where the lowering needed
a value model (Buffers) or a statement form (`finally`, an arrow as a value) behind it.

| # | Rule | Status | Pinned by (`tests/`) |
|---|---|---|---|
| G2-1 | `import * as fs from 'node:fs'`: `fs.name(...)` is that module's adapter row; a name with none, or a namespace import of anything else, refused | new | `g2.rs` (fs probe, real modules); `refusals.rs` (`fs.watch`, `* as m`) |
| G2-2 | an adapter may be a constant, read by name (`LOCK_STALE_MS`, `LOCK_POLL_MS`) | new | `g2.rs` real modules |
| G2-3 | `try` / `finally` (with or without a `catch`) -> Python `try:` / `finally:` | new | `g2.rs` probe (`finallies`: a return through a finally, a throw through two) |
| G2-4 | a `catch` binding read as a value; `_js_get` of a Python exception answers `code` (an `OSError`'s errno name, else `undefined`) and refuses every other property | extended (G1-5) | `g2.rs` probe (`reflection`: `e.code` of a JS Error); fs probe (`code` of every fs failure); `refusals.rs` comment |
| G2-5 | an arrow used as a value (an argument, a `let`) -> a loose nested `def` before the statement (every parameter defaults to `undefined`, extra arguments swallowed, `nonlocal` for what it assigns); refused in a loop and inside a callback lambda | new (J86 rule `nested def` reused) | `g2.rs` probe (`closures`: two closures assigning one local, a call with no arguments); `refusals.rs` (an arrow inside a callback) |
| G2-6 | a block-bodied callback -> the same hoisted `def` | extended (J85 callbacks) | `g2.rs` probe (`doubled`) |
| G2-7 | a module function named as a callback (`rows.map(dumpsLine)`) -> a lambda passing the first N arguments | extended (J85 callbacks) | `g2.rs` probe (`['x','yy'].map(trimmed)`) |
| G2-8 | `o.k op= v` / `o[k] op= v` on a local object, key a local or literal | extended (J86 compound assignment) | `g2.rs` probe (`row.requests += 2`, `row[key] -= 1`); `refusals.rs` (`o.a.n += 1`) |
| G2-9 | `a << b`: folded for small literals, else `_js_shl` (ToInt32, count mod 32) | new | `g2.rs` probe (`1 << 20`); `refusals.rs` (`>>`) |
| G2-10 | `new RangeError(m)`, `instanceof RangeError` | extended (J86 errors) | `g2.rs` probe (`stringify`, `dates`) |
| G2-11 | `static m(...)` -> `@staticmethod`; `C.m(...)` on a compiled class | new | `g2.rs` probe (`Clocked.make()`) |
| G2-12 | `this.f(...)` of a field holding a function -> `self.f(...)` | new | `g2.rs` probe (`Clocked.now`) |
| G2-13 | `x.constructor` (for its `name`) -> `_js_constructor_of` | new | `g2.rs` probe (`names`: Object, Array, a compiled Error, TypeError, Error) |
| G2-14 | `process.pid`, `process.env` as a value | extended (G1-16) | `g2.rs` real modules; `--suite eventlog` (`from_env` with no env) |
| G2-15 | `JSON.stringify(x, replacer, space)` -> `_js_json_stringify_with` | new | `g2.rs` probe (`stringify`: indent 2, a string space, empty containers, a replacer that throws RangeError, `undefined` members, a lone surrogate) |
| G2-16 | `JSON.parse` past CPython's recursion limit -> `_js_json_parse_deep` | extended (G1-7) | `g2.rs` probe (`deepParse`: 50,000-deep array and its malformed twin, 30,000-deep object); J88-2: 20,017 texts, the deep parser and `json.loads` agree on every one |
| G2-17 | `new Date(ms).toISOString()` -> `_js_date_to_iso` | new | `g2.rs` probe (`dates`: toward zero, year 0, -1, 10000, both TimeClip ends, three RangeErrors) |
| G2-18 | `Date.now()` -> `_js_now` | new | `--suite eventlog` beds |
| G2-19 | `.trim()`, `.endsWith()` | new | `g2.rs` probe (`strings`: U+FEFF trimmed, U+001C / U+0085 kept, a lone trail surrogate suffix) |
| G2-20 | `.toLowerCase()` of a non-ASCII string, outside 55 code points and U+03A3 | extended (J86) | `g2.rs` probe (`ÀÉÎ İ ẞ`); J88-2: the 1,462 non-ASCII code points with a lowercase, 55 differ (all assigned after Unicode 15.0); J89-7: the 55 mapped to Node's answer, U+03A3 refused only next to a `Cn` code point or U+0295 / U+1171E (0 wrong against Node 26.13 over every code point alone and in five sigma contexts, on CPython 3.11-3.14); J89-7b: U+03A3 never refused, its Final_Sigma walk run over Node's class for the 307 code points the tables classify apart (0 wrong and 0 refused over every code point in eleven sigma contexts, 402,145 fuzzed strings and 407,044 pairs of the 307, on CPython 3.11-3.14) |
| G2-21 | `m.values()` | new | `g2.rs` probe (`[...m.values()]`) |
| G2-22 | `Object.assign(target, ...sources)` | new | `g2.rs` probe (`Object.assign(new Error, {code})`) |
| G2-23 | `Atomics.wait(new Int32Array(new SharedArrayBuffer(4)), 0, 0, ms)` -> `_js_sleep_ms`; any other `Atomics.wait` refused | new | `refusals.rs`; `--suite storage-log` (the #208 drain) |
| G2-24 | Buffers: `bytes` / `bytearray` / `memoryview`, `.length`, `[i]`, `.toString('utf8' / 'hex')`, `.subarray` | new | `g2.rs` probe (`buffers`) and fs probe |
| G2-25 | an adapter function called with `...xs` of a value proven a list | extended (G1-12) | `g2.rs` real modules (`pyJoin(root, ...DEFAULT_RELATIVE_PATH)`) |

Runtime names added (26): `_js_buffer_to_string`, `_js_m_subarray`, `_js_m_endsWith`, `_js_m_trim`,
`_js_m_values`, `_js_to_int32`, `_js_shl`, `_js_now`, `_js_sleep_ms`, `_js_civil`,
`_js_date_to_iso`, `_js_object_assign`, `_js_constructor_of`, `_js_json_gap`, `_js_json_full`,
`_js_json_stringify_with`, `_js_json_parse_deep` and its two patterns, `_JS_BYTES`,
`_JS_LOWER_DIFFERS`, and the `errno` / `time` imports. Changed: `_js_get` (a Buffer's `length` and
index; a Python exception's `code`, any other property refused), `_js_len` (a Buffer),
`_js_m_toString` (a Buffer), `_js_json_parse` (the deep fallback), `_js_m_toLowerCase` (non-ASCII).
Every other generated module (`workplan`, `pyyaml`, `factfile`, `pricing`, `jobbudget`) recompiles
byte for byte unchanged but for the `# ruff: noqa` header, which gains E741 (a TypeScript name
`l` is kept as spelled). Generated: `logsegment.py` 554 lines, `eventlog.py` 225, `tokenledger.py`
468 (1,247, against the census's 1,208 TypeScript lines: typed bodies write 19 functions twice).

## J89-2 rules (#316 G3 U1: `memory/usage`; `memory/retrieval` lowered, then kept hand-written)

Census (J89-1, `node tools/ts2py-bantamkit/census.mjs` over the two modules): retrieval 5 new kinds and 13
calls, usage 5 calls, among them `>>`, postfix `++`/`--`, `.charCodeAt`, `.match`, `.normalize`,
`Math.round`, `Math.log1p`, `Object.is`, `Float64Array`, `DataView`. Actual: **8 new rules, 3
extended, 1 compiler defect fixed, 6 exact runtime fast paths; 5 new adapter rows** (usage's).

**`memory/retrieval.ts` compiled and answered every conformance case, and was NOT shipped
generated by J89-2** (J89-3 shipped it, below; docs/porting.md, *The usage ledger*, has J89-2's
numbers): its BM25 and ranking loops are
per-element arithmetic over arrays and Map values, which the fact system cannot prove numeric, so
each `+`, `/` and index is a JS-semantics call; a 5,000-fact recall went from 6.1 ms to 78 ms
against `test_storage_bar.py`'s declared 15 ms bar, and `bm25_segments`, `rank_columns` and
`weight_of` ran 23x, 23x and 40x slower. What it needs is recorded there. The rules below that
only retrieval used (G3-3, G3-4, G3-7) are kept and pinned by the probe for that later unit.
Refactors made for it were reverted with it; those kept for usage are pure: `new Date` +
`setUTC*` became Hinnant's `days_from_civil` (`usage.test.mjs` holds the two equal on every day of
years 1..9999), `export { reduce as reduceUsage }` the function's own name, `Math.pow` the
`pysem.pyPow` adapter, the newline count a `latin1` split.

What is still refused, and why: `Math.log`, `Math.log1p` and `Math.pow`. V8's transcendental bits
are not one function of the input across platforms (a straight Python port of its fdlibm `log`
differs from Node on 86 of 40,021 doubles on arm64, where the C compiler fuses multiply-adds), so
no runtime helper reproduces "Node's" answer; a TypeScript port of CPython arithmetic calls a
`pysem.ts` function whose adapter is the CPython operator it ports (`pyPow`).

| # | Rule | Status | Pinned by (`tests/`) |
|---|---|---|---|
| G3-1 | a module-level `let` (a module global; a module function assigning it declares `global`); no initializer, an assignment from a closure, and an import by another compiled module refused | new | `g3.rs` probe (`bump`, `readCounter`), `g3_a_module_let_is_not_importable`; `refusals.rs` `g3_refusals`; usage's `PARSED` memo |
| G3-2 | `i++` / `++i` / `i--` / `--i` as a C-style `for` update on a local -> `_js_inc` / `_js_dec` (ToNumeric, then plus or minus one), `_js_num(i + 1)` when proven a number | new | `g3.rs` probe (`loops`); `refusals.rs` (`o.n++`) |
| G3-3 | `s.charCodeAt(i)` -> `_js_m_charCodeAt` | new | `g3.rs` probe (`codes`: ASCII, BMP, both halves of a pair, a lone surrogate, -1, the length, NaN, 1.9, Infinity, no argument) |
| G3-4 | `s.match(re)` -> `_js_m_match` (a `g` literal: every match over code units, `null` for none; else `exec`) | new | `g3.rs` probe (`matches`: words, none, empty matches, astral text, a non-`g` group match) |
| G3-5 | `x.toFixed(f)` -> `_js_m_toFixed` (exact decimal of the double, ties to the larger) | new | `g3.rs` probe (`fixed`: ties, `-0`, 1e21 and past, NaN, the infinities, 5e-324, 20 and 100 digits; `errors`: 101 and -1 are RangeError); `g3_to_fixed_fuzz_like_node` (40,000 seeded doubles x 0..20 digits against Node's digest) |
| G3-6 | `xs[i] = e` on an array (`_js_put`): an index in range, or the length (an append) | new | `g3.rs` probe (`writes`) |
| G3-7 | `k in m` for a Map or Set (`_js_in`): the prototype's names | new | `g3.rs` probe (`membership`) |
| G3-8 | `buf.indexOf(byte, offset)` on a Buffer (`_js_m_indexOf`), `buf.toString('latin1')` | extended (J86 `indexOf`, G2-24) | `g3.rs` probe (`buffers`: offsets 2, -1, 1.9, 100, NaN; bytes 266 and 99; a non-ASCII latin1 text and its split) |
| G3-9 | a method a declared adapter class names (`Hash.update` / `digest`) | extended (J86 `_js_invoke`) | `g3.rs` probe (`hashes`); `g3_modules_compile_together` |
| G3-10 | the builtin guard for EVERY name, not only module-level ones (`type` -> `type_`): a guarded entry's own `type(x) is str` called the string | defect fixed | `g3.rs` probe (`named(type, len)`); `pyfmt.rs` `names`; it renamed locals in `workplan.py` (`id`), `pyyaml.py` (`ord`, `abs`) and `eventlog.py` (`sorted`) with no change of behaviour |
| G3-11 | exact fast paths at the top of `_js_add`, `_js_mul`, `_js_div`, `_js_mod`, `_js_floor`, `_js_number`, `_js_max` / `_js_min` (two operands), `_js_typeof`, `_js_double_out`, `_js_m_split` (no surrogate: no per-part pass) | new | `g3_numeric_fast_paths_answer_as_the_general_path`: 40,000 random operand pairs, each helper against its own general path (an operand of a `float` / `int` / `str` / `dict` subclass takes it), 373,369 calls, 0 differences |

Runtime names added (12): `_js_inc`, `_js_dec`, `_js_m_charCodeAt`, `_js_m_match`, `_js_m_toFixed`,
`_JS_EXACT` (a 1,200-digit `decimal` context), `_js_buffer_index_of`, `_JS_MAP_PROTO_NAMES`,
`_JS_SET_PROTO_NAMES`, `_js_number_pair`, and the `decimal` import. Changed: `_js_put` (an array
element), `_js_in` (a Map or Set), `_js_m_indexOf` (a Buffer), `_js_buffer_to_string` (`latin1`),
and the fast paths of G3-11. Generated: `usage.py` 495 lines (against 388 TypeScript lines: typed
bodies write most functions twice). G1 and G2's modules recompile byte for byte but for G3-10's
renames.

## J89-3 rules (#316 G3: numeric lowering; `memory/retrieval` generated)

J89-2's retrieval answered every case and ran a 5,000-fact recall in 78 ms against the #204 bar of
15 ms: its BM25 and ranking loops did arithmetic on array elements no fact proved numbers. J89-3
gives the compiler what that code needs, and only where the TypeScript proves it: `Float64Array`
(whose elements a write converts to doubles, so they are proven floats), a proven-float fact with
native IEEE arithmetic, counted loops whose array bounds and element numbers are checked once before
they run, and the key sort `(a, b) => t[b] - t[a] || a - b`. With them `memory/retrieval.ts` is
generated (`_generated/retrieval.py`, 888 lines, in the G1/G2/G3 ts2py call) and the bar is 7.0 ms
(docs/porting.md, *Retrieval*). **5 new rules, 1 extended; 26 runtime names; 6 adapter rows (5
re-added from J89-2's attempt, 1 class), 1 changed.**

| # | Rule | Status | Pinned by (`tests/`) |
|---|---|---|---|
| G3-12 | a proven-float fact (`types::Fact::f64`, `type(v) is float`): a literal Python spells as a float, a Float64Array element read in a proven copy (G3-14), and `+ - * /` of two proven numbers at least one of which is a float. `+ - *` are the native operators (an int within 2**53 converts exactly, so this is IEEE-754's answer); `/` is native with a zero divisor sent to `_js_div` (inline `x / y if y else _js_div(x, y)` for a name or literal divisor, `_js_fdiv(x, e)` otherwise). The result is a float even where the general helpers spell an integral product as an int (the same JS value) | new | `g3_numeric.rs` probe (`arithmetic`: 196 pairs of 0, -0, ±1, 0.5, -2.5, 3, ±1e300, 5e-324, 2**53, ±Infinity, NaN through `+ - * /`, an int operand, a compound divisor) and fuzz |
| G3-13 | `const t = new Float64Array(n)` -> `_js_f64_new(n)` (ToIndex: a fraction truncates, NaN is 0; a negative or past-2**53-1 length is Node's RangeError naming the value; a BigInt is Node's TypeError; an object argument, and a length past 2**26, are refused at run time). `t` may only be indexed (`_js_ta_get`: the float, or `undefined` for a numeric key that is no valid index; -0 is index 0, the string `"-0"` is not), written by index (`_js_ta_put`: ToNumber first, then a float stored at a valid index, nothing otherwise) and measured (`len(t)`); a key that is not numeric is refused at run time. Any other use (as a value: returned, passed, aliased, iterated, spread, a method; bound by `let`; built anywhere but a `const` initializer; `t[i] op= v`) is refused at compile time | new | probe (`lengths`, `reads`, `writes`: 15 lengths, 13 keys, 13 writes against Node); `g3_numeric.rs` `j89_3_a_float64array_that_escapes_is_refused` |
| G3-14 | a counted loop `for (let i = a; i < b; i += 1)` (or `i++`, `++i`, `i = i + 1`) gets a **proven copy**: `if <guard>: for i in range(i, b): <body>` `else:` the general loop. The guard: `i` an int, `0 <= i`, `b` an int (a name the body does not assign, a literal, or a Float64Array's length) no larger than each Float64Array or fresh array the body indexes by `i`; each plain array the body reads at `i` a list that long whose elements over `[i, b)` are proven numbers (`_js_doubles`); each `const` or parameter the body uses as an operand a proven number (`_js_is_double`, unless already proven); each outer `let` the body assigns and uses as an operand ("carried") a proven number, kept only when every assignment in the copy assigns one (else the copy is lowered again without it). The body may hold only expression statements, `if`, `const` / `let`, `return` and an unlabelled `break`; assign only locals, Float64Array elements at `i` and fresh-array elements at `i` (a fresh array: a `const` of an array literal or of `.slice(...)`); push only onto fresh arrays; call only adapters and `Math.max/min/abs/floor/ceil/trunc/round/sign/sqrt`; read members only as `x[i]` and a Float64Array's `.length`; no closure, no loop, no template. So nothing that runs during the loop can change what the guard checked. In the copy `i` is a proven number, `t[i]` / `x[i]` / `fresh[i] = v` are native, and the facts above hold; the copy's own bindings are keyed apart from the general loop's (`Key::Var::ver`) | new | probe (`loops`: `spread` over proven and unproven elements, a `-0` / `1.0` / fractional start or bound, a string `w`; `best` (a carried `let`); `joined` (one that is not)); `j89_3_a_loop_that_could_break_its_guard_has_no_proven_copy` (11 bodies that get no copy, 1 that does) |
| G3-15 | `xs.sort((a, b) => t[b] - t[a] \|\| a - b)` (or `t[a] - t[b]`), `t` a Float64Array -> `_js_sort_by_f64(xs, t, descending, <the comparator>)`: when every item is an int index into `t` and no key it names is NaN, the comparator is a total order, so `xs.sort(); xs.sort(key=t.__getitem__, reverse=descending)` (both stable) is V8's order; otherwise (a NaN key makes the comparator inconsistent, or the items are not such indexes) V8's own sort runs with the comparator (G3-16). Any other comparator is the general `.sort` | new | probe (`sorts`: ties, -0 / 0, two Infinities, NaN keys both ways, duplicated items, empty); `j89_3_only_the_exact_key_comparator_is_a_key_sort` (7 near misses stay `_js_m_sort`) |
| G3-16 | `_js_v8_sort`: V8's `Array.prototype.sort` step for step (binary insertion alone for 7 or fewer elements, else CPython's pre-3.11 TimSort with V8's run, gallop and merge rules), `undefined` last | new (runtime) | the fuzz below: 20,000 rounds whose key sorts hold NaN keys on arrays up to 2,000 long; J89-3 also checked it on 30,000 seeded sorts against Node with identical comparator call counts, where CPython's `list.sort` differed on 561 |
| G3-11 | `_js_mul` of two floats returns a non-integral product directly (`_js_double_out` returned it unchanged) | extended | `g3_numeric_fast_paths_answer_as_the_general_path` (`g3.rs`, unchanged, still 0 differences) |

**The fuzz** (`g3_numeric.rs` `j89_3_numeric_fuzz_like_node`): 20,000 rounds of the probe's
generator (Park-Miller, every product below 2**53, the same in both runtimes): a key sort both
ways of a shuffled, sometimes duplicated index list whose keys hold NaN, ±0, ±Infinity and ties (24,
300 or 2,000 items); the float arithmetic over four random pairs; and `spread` / `best` over arrays
some of whose elements are strings. 60,000 answers, hashed in the compiled code: the digest equals
Node's. Two runtime mutants turn it red (the key sort's fallback as CPython's sort; `_js_fdiv`'s
zero divisor as Infinity).

Runtime names added (26): `_js_f64_new`, `_js_f64_index`, `_js_ta_get`, `_js_ta_put`, `_js_to_f64`,
`_js_fdiv`, `_js_doubles`, `_js_sort_by_f64`, `_js_v8_sort`, `_js_v8_timsort` and its 11 steps
(`_js_v8_lt`, `_min_run`, `_binary_insertion`, `_count_run`, `_merge_collapse`,
`_merge_force_collapse`, `_merge_at`, `_gallop_left`, `_gallop_right`, `_merge_low`, `_merge_high`
with that prefix), `_JS_F64_MAX`, `_JS_FLOAT_KINDS`, `_JS_NUMBER_KINDS`, `_JS_INT_KINDS`,
`_JS_V8_MIN_GALLOP`. Changed: `_js_mul` (G3-11). G1, G2 and usage recompile byte for byte.

**Found, not fixed (for the orchestrator):** the general `.sort(compare)` (`_js_m_sort`, every
compiled module's) is CPython's `list.sort`, which on an INCONSISTENT comparator orders differently
from V8 (561 of 30,000 seeded sorts with NaN keys). Every comparator the compiled modules pass today
is consistent on the values they sort; `_js_v8_sort` (G3-16) is the drop-in fix if one is wanted.

## J89-4a rules (#316 G3 U2: the constructs `memory/store.ts` needs)

J89-4 (9e44aa5c) ran ts2py over `memory/store.ts` with the G1/G2/G3 call and counted **86
refusals**: 34 imports with no adapter, 51 constructs, and one clash in `tokenledger.ts`
(`message.usage` refused because `MemoryStore` declared a method `usage`). J89-4a leaves **0**:
`tests/g3_store.rs` `j89_4a_store_compiles_with_the_committed_modules` compiles store.ts with the
seven modules of that call (generating it is J89-4b's). Of the 51 constructs, 18 are lowered by the
rules below; 25 were adapter calls the new rows resolve (16 `HotIndex` / `ColdIndex` method calls,
the two `new`s, 5 `instanceof`, 2 `Buffer.byteLength`); 8 went with a TypeScript change whose Node
answers are unchanged (docs/porting.md, *The store's constructs*): `Date.UTC`, three `getUTC*` and
`Math.round` with D1's fix (the day is `parseTs`'s), the run-time `new RegExp(..., 'u')` moved to
`pysem.pySearchWord` (an adapter), `memo ??= usage()` written as an `if`, `.filter(matchesMd)` as
`.filter((name) => matchesMd(name))`. The clash went with store.ts's private `usage()` renamed
`usageLedger()`: a receiver's type is never a proven fact (types.rs), so ts2py cannot tell
`message.usage` (a plain object's property) from the method, and the refusal stays
(`j89_4a_a_method_name_still_refuses_a_property_read_of_that_name`). One more construct the census
could not see was found by running the compiled store: `NOT_ONE_LINE.lastIndex = 0` around an
`exec` on a `g` regex (accepted, then refused at run time); store.ts now uses a non-`g` twin, and
the write is refused at compile time (G3-26). **10 new rules (one a refusal), 2 extended; 4 runtime names; 34
adapter rows (a new kind, `ImportedClass`), 1 adapter extended.**

| # | Rule | Status | Pinned by (`tests/`) |
|---|---|---|---|
| G3-17 | `a >> b` -> `_js_sar` (ToInt32 of the left, the count's low five bits, Python's arithmetic `>>`) | new | `g3_store.rs` probe (`shifts`: 29 left values incl. ±0, Int32 edges, 1e21, 2**53+1, NaN, ±Infinity, strings, booleans, null, undefined × 13 counts incl. 32, 33, -1, 1.9, NaN, `'3'`, 2**32+1; the bisect `(lo + hi) >> 1`) and the fuzz below |
| G3-18 | `a.forEach(cb)` (an array) -> `_js_m_forEach`: `cb(item, index, a)` for each index below the length read at the start that is still present; answers `undefined` | new | probe (`eaches`: a callback that pushes, one that pops, the third argument) |
| G3-19 | `m.keys()` -> `_js_m_keys`: a Map's keys, a Set's items, an array's indexes, as a fresh list (the Map snapshot of SUBSET.md's known limits, as `values`) | new | probe (`keyed`: Map, Set, array, spread, empty) |
| G3-20 | `a.copyWithin(t, s, e?)` -> `_js_m_copyWithin`: ECMA-262's bounds (ToIntegerOrInfinity, negative from the end, clamped), the overlap copied as through a temporary | new | probe (`copies`: 20 argument lists incl. negatives, NaN, ±Infinity, fractions, strings, overlap both ways; `binarysort`'s shift) |
| G3-21 | `continue` in a C-style `for` (with any update): `first = True` / `while True:` / `if first: first = False` / `else: <update>` / `if not (<test>): break` / the body, so a Python `continue` reaches the update, then the test, as JS's does | extended (G1's refusal) | probe (`continues`: `+=` and `--` updates, nested loops with `continue` and `break`, a test with a side effect counted, store.ts's `old < start + count`) |
| G3-22 | a module `function*` -> a Python generator function: `yield <v>;` as a statement (not inside a `try`: a JS `break` closes the generator at once, Python when it is collected), `return;` only; one body, untyped; a body with no `yield` still a generator. Its call is allowed only as a for-of's iterable or an array spread's argument (also across modules, `ModuleExports::generators`), so its object is never held and iterated again after a `break` | new | probe (`generators`: early `return`, a consumer that breaks, a second call after one was abandoned, `[...g()]`, a generator with no `yield`); `j89_4a_refusals` (held in a const, passed as a callback, `yield*`, a read `yield`, `return 2`, a `yield` in a `try`, a generator method) |
| G3-23 | a hole in a for-of array pattern (`for (const [, p] of xs)`) binds nothing | new | probe (`holes`) |
| G3-24 | a spread argument to `.splice` (`a.splice(i, n, ...xs)`), `xs` proven a list | extended (J86 `.push(...xs)`) | probe (`splices`); `j89_4a_refusals` (a string spread) |
| G3-25 | `\s` / `\S` outside a class -> JS's set spelled out (U+0009-U+000D, U+0020, U+00A0, U+1680, U+2000-U+200A, U+2028, U+2029, U+202F, U+205F, U+3000, U+FEFF; Python's `\s` differs on U+001C-U+001F, U+0085, U+FEFF); inside a class still refused | new | probe (`spaces`: every code unit 0..0xFFFF `/\s/` matches, Node's list; store.ts's `/:(\s|$)/` on 11 heads; `\S`); `lower.rs` `regex_translation` |
| G3-26 | `re.lastIndex = n` refused at compile time (the subset models no `lastIndex`) | new (refusal) | `j89_4a_refusals` |
| G3-27 | `new Date().toISOString()` -> `_js_date_to_iso(_js_now())` | new | probe (`clock`: the shape and length) |
| G3-28 | an `ImportedClass` adapter (below): `new C(...)`, `instanceof C`, and its methods dispatched (`_js_invoke` / `_js_dispatch`) in a module that imports it and nowhere else; a property of one of those names on anything else reads (`pool.names`), and on an instance the runtime refuses it as a value | new | `j89_4a_imported_class_methods_stay_in_their_module` |

**The fuzz** (`g3_store.rs`, the probe's `fuzz(20000)`): 20,000 seeded `a >> b` (Park-Miller) over
Int32 edges, fractions and magnitudes past 2**32 with counts -5..64, folded into one number: Node
printed 302436588 and the compiled Python prints it. Two runtime mutants turn it red (the count
taken mod 32 with a negative count as 0: 795140807; the left truncated without ToInt32's wrap:
-547775272).

**The day** (D1, `candidatesDone`'s `ordinal`): 30,000 seeded strings (16,744 of them real days of
the years 1..9999, the rest out-of-range months and days, year 0000, Feb 29 of every kind of year,
mutated characters, trailing text): Node's new ordinal agrees with CPython's `date.fromisoformat`
behind store.py's `_ISO_DAY_RE`, and with the generated `usage.parse_ts` the compiled store calls,
on all 30,000; the old `Date.UTC` ordinal disagreed on 3,908.

Runtime names added (4): `_js_sar`, `_js_m_forEach`, `_js_m_keys`, `_js_m_copyWithin`. G1, G2, G3
U1 and the codec recompile byte for byte.

## Adapters (J86)

Declared in `src/adapters.rs`, written in `src/adapters.py`. Measured against Node's own
implementation (runtime-ts `dist/`) on 2026-11-15:

| TypeScript | Python | Why it is the same function | Measurement |
|---|---|---|---|
| `pyFloatRepr` (`runtime-ts/src/memory/pyfs.ts`) | `py_float_repr(x)` = `repr(float(x))` | Python is the reference: the TypeScript ports CPython's `repr(float)` | 120,019 doubles (100,000 random bit patterns, 20,000 short decimals, 19 edge values incl. ±0, NaN, ±Infinity, 5e-324, 1e16, 1e17): 0 disagreements |
| `pyStrip` (`runtime-ts/src/pysem.ts`) | `py_strip(s)` = `s.strip()` | Python is the reference: the TypeScript ports `str.strip()`; it builds its regex at run time with a `$&` replacement, which ts2py refuses | all 1,114,112 codepoints: the stripped sets are the same 29 (symmetric difference 0), and none is stripped from inside a string; 20,000 random strings over whitespace, astral and lone-surrogate characters: 0 disagreements |
| `TextDecoder` (Node global) | `TextDecoder('utf-8').decode(b)` = `bytes(b).decode('utf-8', 'replace')` minus one leading U+FEFF | WHATWG UTF-8 decode replaces each maximal invalid subpart with one U+FFFD and drops a BOM; CPython's `replace` handler substitutes the same subparts | 30,000 random byte strings biased to UTF-8 edge bytes (10% with a BOM): 0 disagreements |
| `Date` (Node global) | `new Date()` (no argument) with `getFullYear` / `getMonth` / `getDate` from `datetime.datetime.now()` | Python is the reference: the one use, `todayLocal`, is defined by its doc comment as `date.today().isoformat()` (local) | not measured (time-dependent); a `Date` with an argument raises |

`pysem.ts` is therefore not compiled: the codec reaches only `pyStrip` from it.

### Adapters (J87-3, #316 G1)

Measured against Node v26.13.0 (`runtime-ts` `dist/` and Node's own builtins) on 2026-11-15:

| TypeScript | Python | Why it is the same function | Measurement |
|---|---|---|---|
| `pyRepr` (`pysem.ts`) | `py_repr(s)` = `repr(s)` | Python is the reference: the TypeScript ports `repr(str)` | the hand-written pricing module used `!r`; `--suite pricing` (astral, quote and newline model names) |
| `cmpCodepoint` (`pysem.ts`) | `cmp_codepoint(a, b)` | Python is the reference: it exists to order as `sorted()` does, by code point; same return values (-1, 1, the length difference) | `--suite pricing` (`astral model names`, `astral unknown top keys`) |
| `assetsRoot` (`assets.ts`) | `assets_root()` = `str(bantamkit.assets.assets_root())` | Python is the reference: `assets.ts` mirrors it arm for arm; each runtime resolves its own pack | `--suite pricing` (`load: the shipped table`) |
| `BantamError` (`errors.ts`) | `BantamError`: `bantamkit.client.BantamError` with `_JsError`'s face; own `name` = the constructing class's JS name | Python is the reference: `errors.ts` says it is the Python base; built lazily (PEP 562) so a module that never uses it does not import `bantamkit.client` | `g1.rs` (`PriceTableError: ...` by `name` and message); `test_pricing.py` (`except BantamError`) |
| `existsSync` (`node:fs`) | `exists_sync(p)` = `os.path.exists(p)`; a non-string argument is false | stat succeeds (symlinks followed), false on any error, as Node | 18 paths (a file, a directory, each with a trailing slash, missing, a dangling symlink, a symlink loop, a symlink to a file, `''`, `.`, `/`, a mode-000 directory, with a trailing slash, and a file inside it, `x//f`, `x/./f`, `x/d/../f`, a missing non-ASCII name): 0 disagreements |
| `readFileSync(p, 'utf8')` (`node:fs`) | `read_file_sync`: `open(p, 'rb').read().decode('utf-8', 'replace')` | Node's UTF-8 decode replaces each maximal invalid subpart with one U+FFFD and keeps a BOM; so does CPython's `replace` handler. A failure is CPython's `OSError` from `open()` | 30,000 random byte strings biased to UTF-8 edge bytes (10% with a BOM) against `Buffer#toString('utf8')`, and 2,000 of them written to files and read back with `readFileSync`: 0 disagreements |
| `join` (`node:path`) | `path_join(*parts)`: `lib/path.js`'s `posix.join` + `normalizeString` (from `path.posix.join.toString()` of Node 26.13), `win32.join` on Windows | the same statements over the same UTF-16-free inputs; on win32, a colon other than a drive's and a path whose last character dropped leaves a reserved device name are refused (Node's newer reserved-name rules there are not ported) | 60,000 random joins of 1-4 parts over separators, dots, drive and UNC prefixes, device names and non-ASCII: 0 disagreements with `path.posix.join`; 41,055 with `path.win32.join` (18,945 refused): 0 disagreements |
| `process.env` (Node global) | `process_env(k)` = `os.environ.get(k, undefined)` | each runtime reads its own process environment; the hand-written module read `os.environ` | `test_pricing.py` (`BANTAMKIT_PRICES`) |

A path holding a NUL or a lone surrogate is refused by both fs adapters (Node throws its own
TypeError for a NUL and writes a lone surrogate as U+FFFD; CPython raises `ValueError` and maps some
lone surrogates to bytes).

### Adapters (J88-2, #316 G2)

Measured against Node v26.13.0 on 2026-11-15. Node builtins are pinned by `tests/g2.rs`'s fs
probe, which runs the same calls on the same directory under Node and under the generated Python
and compares every answer (a file, a directory, a symlink to one, invalid UTF-8, a NUL path).

| TypeScript | Python | Why it is the same function | Measurement |
|---|---|---|---|
| `statSync`, `lstatSync`, `fstatSync`, `Stats` (`node:fs`) | `os.stat` / `os.lstat` / `os.fstat` as a `Stats` (`size`, `mtimeMs` = `sec * 1e3 + nsec / 1e6`, `isDirectory` / `isFile` / `isSymbolicLink` from `st_mode`. CORRECTED (J95-J): on Windows a `lstatSync` answer (`_NtStats` / `_NtBigIntStats`) types a name-surrogate reparse point (`_nt_link`: a symlink, a directory junction) as a link and as neither a directory nor a file, as libuv's `lstat` reports `S_IFLNK`; CPython's `os.lstat` reports a junction `S_IFDIR`, so `isDirectory()` was true for it as well as `isSymbolicLink()`. `statSync` follows the junction to its target, a directory, on both sides; `fstatSync` cannot see one. CORRECTED AGAIN (J95-F, owner rulings W2/W3 2026-12-05): a reparse point is a link to `lstatSync` only where libuv's `fs__readlink_handle` reads it (a symlink, any target; a WSL symlink; a junction to `\??\<drive>:`; an app execution alias naming an absolute `<drive>:\` target), its size the target's WTF-8 length; any other (a volume mount point, another name surrogate, a cloud placeholder) is followed (`fs__stat_impl(req, 0)`), and `readlinkSync` answers `fs__readlink_handle`'s string (`\??\` stripped, `\??\UNC\` read as `\\`), EINVAL where it reads none. The reparse buffer is read with `DeviceIoControl(FSCTL_GET_REPARSE_POINT)` through ctypes (`_nt_reparse_point`). Unmeasured on Windows) | libuv's stat fields as Node combines them; libuv 1.52.1 `src/win/fs.c` `fs__stat_assign_statbuf` ("symlinks and mount points, both of which are treated as POSIX symlinks") | fs probe: sizes, types, a symlink both ways, ENOENT / ENOTDIR / ERR_INVALID_ARG_VALUE codes; J95-J: faked Windows `lstat` results (`test_ts2py_rm_sync_windows.py`, red on the old type tests) and a real junction where `os.name == "nt"` |
| `readdirSync` | `os.listdir` of the path as `os.fsencode` encodes it, names decoded with U+FFFD | Node decodes entry names as UTF-8 with replacement; directory order either way | fs probe |
| `mkdirSync(p, {recursive: true})` | `os.makedirs(exist_ok=True)` | EEXIST for a file in the way, ENOTDIR for a file on the path | fs probe |
| `renameSync`, `linkSync` | `os.replace`, `os.link` | rename(2) replacing the target; link(2) | fs probe (EEXIST for a second link) |
| `rmSync(p, {force: true})` | unlink, ENOENT ignored, a directory refused; J95-J: on Windows a name-surrogate reparse point that `os.lstat` reports `S_IFDIR` (a junction) is removed as the link (`os.rmdir`), not refused (unmeasured on Windows) | Node's `rm` of a file without `recursive`; for a junction, `validateRmOptionsSync`'s `lstatSync(...).isDirectory()` is false and MSVC's `symlink_status` is `file_type::junction`, so `std::filesystem::remove` removes it | fs probe; J95-J faked Windows `lstat` |
| `openSync`, `closeSync`, `writeSync`, `readSync`, `appendFileSync` | `os.open` with `stringToFlags`'s bits, mode 0o666, O_BINARY on Windows; one `os.write`; `os.pread`; an `a`-mode loop | the syscalls Node's binding makes | fs probe (EEXIST for `wx` twice, a pread at 4 and past EOF); `test_write_over_and_rotate_write_temp_then_rename` and its Node twin (the order and mode of a crash-safe write); J88-RF F1: `writeSync` answers a short count as write(2) does, and `logsegment.ts`'s `writeAll` loops on it, so a short write is never renamed into place (`test_a_short_write_renames_nothing_over_the_log` and its Node twin) |
| `readFileSync(p)` with no encoding | the bytes (`open(p, 'rb')`) | a Buffer | fs probe (EISDIR for a directory) |
| `dirname`, `basename` (`node:path`) | lib/path.js `posix` / `win32` ported | the same statements | 60,000 random paths over separators, dots, drive letters, colons and non-ASCII: 0 disagreements on each of the four functions |
| `gzipSync`, `gunzipSync` (`node:zlib`) | `gzip.compress(mtime=0)`; `gzip.decompress` with Node's refusals | RULED for the compressed bytes (Chromium zlib's deflate stream: 300 of 300 inputs differ from CPython's zlib at level 6 too); decompression equal | nine shapes (empty, one and two members, zero padding, trailing garbage, truncated, a bad CRC, plain text, two magic bytes): CPython returned `b""` for the empty input where Node throws Z_BUF_ERROR, and the adapter throws. J88-RF F5: two more shapes differ and are left as they are (a member, a zero, a non-zero byte; a member, a zero, a member: Node ends the input at the zero), named in `docs/porting.md`; neither runtime writes them |
| `randomBytes` (`node:crypto`) | `os.urandom` | the OS CSPRNG | only the count and use are compared |
| `TextDecoder` (`fatal`, `ignoreBOM`) | strict `bytes.decode('utf-8')` raising Node's TypeError (code ERR_ENCODING_INVALID_ENCODED_DATA); the BOM kept with `ignoreBOM` | WHATWG's well-formed UTF-8 and CPython's strict codec accept the same byte strings | 40,000 random byte strings biased to UTF-8 edge bytes, 33,013 refused by Node: 0 disagreements |
| `Buffer.from(s, 'utf8')`, `Buffer.concat`, `Buffer.alloc` | `s.encode` with each lone surrogate as U+FFFD, a bytes join, `bytearray(n)` | Node's UTF-8 encoder writes EF BF BD for a lone surrogate | `g2.rs` probe |
| `process.pid`, `process.env` (a value) | `os.getpid()`, `dict(os.environ)` | each runtime its own process | `--suite eventlog` |
| `cmpCodepoint`, `pyExists`, `pyIsDir`, `pyJoin`, `pyParent`, `pyName`, `osErrorClassName`, `PyOSError` (`memory/pyfs.ts`) | the CPython call each ports (`Path.exists`, `Path.is_dir`, `str(PurePath(...))`, `.parent`, `.name`, the errnomap table, `OSError`) | Python is the reference (`pyfs.ts` is the CPython OS seam) | `--suite eventlog` (beds: a never-saved store, a parent that is a file, the errno names), `--suite store` |
| `bantamkitDirFor`, `ensureBantamkitGitignore` (`memory/store.ts`) | `bantamkit.memory.store`'s functions (since J89-4b the shim over the generated ones) | reached only by a call that compiles the event log WITHOUT store.ts (ts2py's G2 tests); the committed event log imports the compiled store (`from .store import ...`, J89-4b) | `--suite eventlog` (`.gitignore` beds), `--suite store` |
| `exclusive`, `LOCK_STALE_MS`, `LOCK_POLL_MS` (`storage/lock.ts`) | **RETIRED by J90-2 (#316 G4):** compiled, `_generated/lock.py` (`from .lock import ...`); was `bantamkit.storage.lock` (the context manager around `body(held)`) while G4 was not generated | the same TypeScript, compiled | `--suite storage-lock`, `--suite storage-log` (#208 beds) |

`existsSync` changed with them: a NUL in the path answers `false` (Node validates inside its
`try`), and a lone surrogate is looked up as the U+FFFD Node's encoding writes, where J87-3 refused
both.

J88-RF (F4a, F4b): every G2 fs adapter and the `exclusive` lock adapter hand a path to the OS as
Python's own `os` functions encode it (`os.fsencode`): a POSIX surrogateescape code point
(U+DC80..U+DCFF, an undecodable byte of a real name) is that byte, and only a lone surrogate no
encoding takes becomes the U+FFFD Node writes. The lock is named from the same path as the data
(it raised `UnicodeEncodeError` on a lone surrogate before). The target-specific row is in
`docs/porting.md`.

### Adapters (J89-2, #316 G3 U1)

Measured against Node v26.13.0 on macOS arm64, 2026-11-15.

| TypeScript | Python | Why it is the same function | Measurement |
|---|---|---|---|
| `pyPow` (`pysem.ts`) | `float ** float` (a negative base refused: Python answers a complex); since J89-3 Infinity where `**` overflows | Python is the reference: usage.py's `0.5 ** (age / half)`; where CPython raises OverflowError, Node's `Math.pow` answer (Infinity) | Node's `Math.pow(0.5, y)` and CPython agree on 30,000 of 30,000 doubles (`Math.pow(x, 0.37)` differs on 131); `--suite recall-usage` (`future:`, agreeing since J89-3) |
| `pyRealpath` (`memory/pyfs.ts`) | `os.path.realpath(_os_text(p))` | Python is the reference: J89-1F's port of `os.path.realpath(strict=False)`, under the G2 path policy (`_os_char`) | `--suite recall-usage` (`storeId` of a dangling symlink, a path below one, a lone surrogate, the ruled U+DC80) and `--suite skill-layer` |
| `createHash`, `Hash` (`node:crypto`) | `hashlib.sha256` over the string's UTF-8, a lone surrogate as U+FFFD, a POSIX U+DC80..U+DCFF as its real byte (the G2 path policy: the one caller hashes a path) | Node's UTF-8 encoder writes EF BF BD for a lone surrogate | `g3.rs` probe (`hashes`: empty, `héllo`, an astral character, a lone U+D800); `--suite recall-usage` `storeId` cases |

### Adapters (J89-3, #316 G3)

The rows J89-2's retrieval attempt used, re-added with it (`pysem.ts` holds each function, moved
from `retrieval.ts` unchanged; `adapters.rs` says why each is faithful). Measured against Node
v26.13.0 on macOS arm64.

| TypeScript | Python | Why it is the same function | Measurement |
|---|---|---|---|
| `pyRoundFloat9` (`pysem.ts`; was `retrieval.ts`'s `pyRound9` body) | `round(x, 9)` | Python is the reference: CPython's `double_round` (half to even on the exact binary value) | `--suite recall-retrieval` (`pyRound9` against `round(x, 9)`, 1,000 seeded doubles, bits) |
| `pyLog`, `pyLog1p` | `math.log`, `math.log1p` | Python is the reference: retrieval.py's idf and usage weight; Node's last bit differs (J89-2: 549 and 561 of 30,000), absorbed by the nine-decimal rounding every score takes | `--suite recall-retrieval`, `recall-gate` |
| `pyNfkcLower` | `unicodedata.normalize('NFKC', s).lower()` | Python is the reference: retrieval.py's tokenizer | `--suite recall-retrieval`, `recall-strings` |
| `pyWordchar` (and `WORDCHAR`, moved to `pysem.ts`) | `unicodedata.category(ch)[0] in 'LNM'` | Python is the reference: retrieval.py's `_wordchar` | `--suite recall-retrieval` (`stale`, the tokenizer) |
| `CountsView` (`memory/queries.ts`, class, `scan` only) | a class no Python code builds | declared for `bm25Rows`'s `row.scan(...)`; Python's rows are Maps, and `'scan' in` a Map is false | `--suite recall-queries` |


### Adapters (J89-4a, #316 G3 U2)

Every import of `memory/store.ts` that is not compiled. `ImportedClass` (new): a class whose
methods dispatch only in a module that imports it (`adapters.rs`), so `HotIndex.names` and
`ColdIndex.add` do not turn every `Set.add` of the call into a dispatch, and `pool.names` (a plain
object's field) still reads. Exercised end to end by running the compiled store (a scratch compile,
J89-4b's to ship) and Node's over the same saves, recall, lookup, `candidatesDone` and archived
recall: identical answers, identical store trees and index file lists.

| TypeScript | Python | Why it is the same function |
|---|---|---|
| `homedir` (`node:os`) | `str(Path.home())` | Python is the reference: store.py passes `Path.home()` in each place store.ts calls `homedir()`; the two differ only for a set but empty `HOME` |
| `pySearchWord` (`pysem.ts`, new: store.ts's `DONE_WORD_RE` moved there) | group 1 of `re.compile(r'\b(' + alternatives + r')\b', re.IGNORECASE).search(text)` | Python is the reference: store.py's `_DONE_WORD_RE`; J89-1F and J89-2 swept the Node regex against it (`--suite store`) |
| `HotIndex`, `INDEX_DIR_ENV` (`storage/hotindex.ts`) | **RETIRED by J90-2 (#316 G4):** compiled, `_generated/hotindex.py` (the store imports it at its end: an import cycle); was `bantamkit.storage.hotindex`, imported when the first index was built, with Map faces over its dicts (`_JsReadMap`) | the same TypeScript, compiled |
| `ColdIndex`, `ColdIndexError` (`storage/coldindex.ts`) | **RETIRED by J90-3 (#316 G4):** compiled, `_generated/coldindex.py` (`from .coldindex import ColdIndex, ColdIndexError`, at the end of the store: an import cycle through the hot index); was `bantamkit.storage.coldindex`, `add` taking a Map, `query` answering lists, its `ColdIndexError` restated as a JS Error | the same TypeScript, compiled |
| `PyScalar` (`memory/pyyaml.ts`); `extraOf`, `formatFact`, `lifecycleOf`, `parseFrontmatter`, `pyList`, `pySplit`, `pyTruthy`, `todayLocal`, `VALID_OUTCOMES` (`memory/factfile.ts`); `pyStrip` (re-exported from `pysem.ts`) | the class, functions and constant ts2py compiled from the same TypeScript (`_generated/pyyaml.py`, `_generated/factfile.py`, the #315 call kept apart), imported lazily | the same TypeScript, compiled; J89-4b decides `parseFrontmatter` / `formatFact`'s Python boundary (factcodec's PyYAML fallback, #315's owner ruling) |
| `asPyOSError`, `matchesMd`, `pyLexists`, `pyMkdirParents`, `pyMtimeDate`, `pyParents`, `pyReadText`, `pyReplace`, `pyScandirNames`, `pyScandirProbe`, `pySuffix`, `pyUnlink`, `pyWriteText`, `pyWriteTextAtomic`, `sortedPathNames`, `PyUnicodeDecodeError` (`memory/pyfs.ts`) | the CPython call each ports (its doc comment): `OSError` passed through, `fnmatch(name, '*.md')`, `os.path.lexists`, `Path.mkdir(parents=True, exist_ok=True)`, `date.fromtimestamp(st_mtime)`, `PurePath.parents`, `Path.read_text` (a `UnicodeDecodeError` as `PyUnicodeDecodeError`, a JS Error with CPython's message), `os.replace`, `os.scandir` names / probe, `PurePath.suffix`, `Path.unlink`, `Path.write_text`, store.py's `_write_text_atomic` carried statement for statement, a stable sort by `os.path.normcase` | Python is the reference: pyfs.ts is the CPython OS seam |
| `Buffer.byteLength(s, 'utf8')` (Node global) | `len(s.encode('utf-8', 'surrogatepass'))` | a lone surrogate is three bytes either way (U+FFFD's, as `Buffer.from` writes it); `g3_store.rs` holds it to `len(buffer_from(s))` over 20,000 seeded strings and the probe to Node over 9 |
| `statSync(p, {bigint: true})` (extended) | `BigIntStats`: `size`, `mtimeNs` (`st_mtime_ns`, exact) and `mtimeMs` as BigInts | libuv's `sec * 1e9 + nsec`, which `st_mtime_ns` is |

### Adapters (J89-4b, #316 G3 U2: the store generated)

`store.ts` is compiled into `_generated/store.py` and shipped (the shim is `bantamkit.memory.store`).
What the J89-4a rows needed to be faithful once a real store runs through them, each held by
`--suite store` (0 failures; the two `G3 as Node` store-root rulings went STALE by design and are
agreeing cases) and by `g3_store.rs` `j89_4b_store_os_seam_answers_like_node` (red against any
other spelling of the lines Node printed):

| TypeScript | Python | Why it is the same function |
|---|---|---|
| `pyOSErrorText`, `pyOSErrorStrerror` (`memory/pyfs.ts`, new) | `str(e)` and `str(e.strerror)` of the CPython `OSError` | Python is the reference: a `PyOSError` ports CPython's `OSError` (its constructor builds `message` as `OSError.__str__`). A compiled `e.message` / `e.strerror` read of a Python exception stays refused (Node's own fs errors spell both differently), so store.ts asks these two functions where it holds a `PyOSError`: the `skipped` reason, `unwritable` and `unreadable` |
| the J89-4a `pyfs.ts` rows that take a path (`pyLexists`, `pyMkdirParents`, `pyMtimeDate`, `pyReadText`, `pyReplace`, `pyScandirNames`, `pyScandirProbe`, `pyUnlink`, `pyWriteText`, `pyWriteTextAtomic`) and the `HotIndex` adapter's source path | the same CPython calls, of the path as Node's fs receives it (`_store_path`): the G2 path policy (`_node_path`: a lone surrogate CPython cannot encode is U+FFFD, a POSIX surrogateescape code point the real byte), and a NUL the `OSError` `asPyOSError` makes of Node's `ERR_INVALID_ARG_VALUE` (errno 0, strerror `ERR_INVALID_ARG_VALUE: <Node's message>`, the inspected path cut at 128 UTF-16 units); `pyLexists` of a NUL is false (the port's bare catch) | the store's root is the caller's string, and Node's answer for one no encoding takes is the G2 policy's (`docs/porting.md`, the `G3 as Node` store-root rows, now closed) |
| `parseFrontmatter`, `formatFact` (`memory/factfile.ts`) | **Since J103-B1 (owner ruling R5, 2026-12-11) there is no PyYAML fallback: `held_frontmatter` re-raises the codec's `FactParseError`, `held_fact_text` the codec's `YamlEmitError`; the named `!!set` hold PyYAML still read went in J103-B5 (owner ruling Q4: refused by the `!` indicator, as on Node), so no fact file is read with PyYAML. WAS:** inside bantamkit: `factcodec.held_frontmatter` (`load_frontmatter`: the compiled codec, then PyYAML where it refuses; a PyYAML refusal a JS Error carrying `str(e)`; a non-mapping `frontmatter is not a mapping`) and `factcodec.held_fact_text` (`fact_text` over the Python values the fact stands for); outside it (ts2py's tests) the compiled codec alone | #315's owner ruling: generated + PyYAML fallback. A value the codec's shape cannot hold as Python holds it is carried opaque (`factcodec._Opaque`, a `PyScalar` whose `text` is `str()` of the value), so the #120 rulings and the malformed-message rulings hold unchanged |
| `bantamkitDirFor`, `ensureBantamkitGitignore` | (the rows above, kept) | the committed event log now imports the compiled store's; the rows serve only a call that compiles the event log without store.ts |



## J89-5 rules (#316 G3 U3: `memory/native.ts` generated)

`native.ts` joins the G1/G2/G3 call and is shipped as `_generated/native.py` (the shim is
`bantamkit.memory.native`). Two constructs and two adapter rows; J89-4a's method-name clash ruling
stands (a member named like a method a compiled or adapter class declares is refused unless a
DECLARED TYPE makes it a data field), and both constructs only widen where a declared type exists:

| Construct | Lowering | Why it is the same | Measurement |
|---|---|---|---|
| `import { type Pool }` / `import type { Pool }` from a compiled module of the call | the type's data fields (`TypeDecls::fields` of the declaring module) declared under the local name, so `pool.facts` reads the field (`_js_get`) as it does in store.ts | a type annotation changes nothing at run time in Node; the read is the same `_js_get` an undeclared non-method name gets, and on a compiled-class instance `_js_object_get` still refuses a method read at run time | `g3_store.rs` `j89_5_an_imported_type_declares_its_data_fields` (Node: `[[1,2],null]`; the same read through an undeclared object stays refused) |
| an annotated arrow parameter (`(o: Omission) => o.count`) | the annotation's data fields declared for the parameter, as `bind_params` does for a function's | as above; tokenledger.ts annotates its one omission callback, which `NativeStore.count()` (a class method of the call now) would otherwise refuse | `g3_store.rs` `j89_5_an_annotated_callback_parameter_declares_its_fields` (Node: `[2,5]`; unannotated stays refused) |

| TypeScript | Python | Why it is the same function |
|---|---|---|
| `DUPLICATE` (`storage/hotindex.ts`) | **RETIRED by J90-2 (#316 G4):** compiled (`from .hotindex import DUPLICATE`); was `bantamkit.storage.hotindex.DUPLICATE`, imported lazily | the same TypeScript, compiled |
| `parseNative` (`storage/hotindex.ts`; since J90-2 `storage/nativefact.ts`) | **RETIRED (J103-B1): `storage/nativefact.ts` is compiled; no adapter. WAS:** `divergence.parse_fact`, answering `{name, description, type, body}` and, since J90-2, `meta` (see *J90-2 rules*), its `MemoryValidationError` restated as the adapter's `BantamError` with the same message | Python is the reference, kept by the #228 ruling (`docs/porting.md`): `parseNative` is `divergence.parse_fact` for the native shape (its doc comment). The layer reads every file through exactly the function the hand-written layer called, so `--suite recall-strings` (the native pool), `skill-layer` and `hooks` compare the same reads |

TS refactors (Node's answers unchanged; types and a guard only): native.ts's two `skipped?.push(...)`
are `if (skipped != null) skipped.push(...)` (optional chaining on a call is outside the subset; `!=
null` short-circuits on exactly the two values `?.` does); tokenledger.ts's omission callback is
annotated `(o: Omission)`.

Runtime and adapter changes, each answering what it replaces (`g3_store.rs`
`j89_5_codepoint_sort_and_join_memo_answer_as_the_paths_they_replace`, 20,000 seeded inputs, 0
differences; red under a UTF-16-order mutation of the sort, 8,704 differences):

| Where | Change | Why it is the same |
|---|---|---|
| `_js_m_sort` (runtime) | a comparator marked `_js_codepoint_order` (only `cmp_codepoint`'s adapter) over a list of strings sorts with Python's own `str` order, the comparator never called | Python compares `str` by code point, which is `cmpCodepoint`'s order; both sorts are stable and the strings it ties are equal |
| `py_join` (adapter) | `str(PurePath(*parts))` memoised (8,192 entries) for string parts | `PurePath` reads no filesystem: the same parts give the same string on one OS |
| `_native_bantam_error` (adapter) | restates into the `BantamError` class already built (`globals()`) | a FIX: a direct `__getattr__` call built a second class, so a module that had imported `BantamError` saw `instanceof BantamError` false for a restated error. Found by the native layer (`candidates` raised on a malformed file); `--suite recall-strings` `native candidates past a malformed file and a duplicate name` is red without it |

## J89-5a rules (#316 G3 U3: `memory/queries.ts` generated)

`queries.ts` joins the G1/G2/G3 call and is shipped as `_generated/queries.py` (the shim is
`bantamkit.memory.queries`). One compile rule, six adapter rows and a widened one, and TS
refactors for the rest of J89-5's census; no runtime helper was added.

| Construct | Lowering | Why it is the same | Measurement |
|---|---|---|---|
| a method of a class no export names (`CountsView`: `has`, `get`, `keys`, `scan`, `at`) | a method name in its own module only (`scan_module` answers it apart; `lib.rs` adds it to that module's `class_methods`), as J89-4a's `ImportedClass` rows are; an exported class's names still reach every module | the class reaches another module only as a value a function returned; there `m.get(k)` is `_js_m_get`, which refuses an instance at run time (`_js_outside`), and a read of the name is `_js_get` -> `_js_object_get`, which refuses a method read: the other modules answer as Node or refuse, never differently. Without it every `.get` / `.has` / `.keys` of the eleven modules of the call would dispatch at run time (J89-5a measured the diff: eventlog, native, retrieval, store, tokenledger and usage each gained `_js_dispatch`), and the codec call's `factfile.py` loses the `push` dispatches pyyaml.ts's private `Emitter` gave it | `g3_store.rs` `j89_5a_a_private_class_keeps_its_method_names_in_its_module` (Node: `[[1,true],[null,false],[5,true],5,1,[...]]`; Python the same with the cross-module call refused); red when the private names are put back into the call's set |

| TypeScript | Python | Why it is the same function |
|---|---|---|
| `parseJson` (`pyjson.ts`) | `parse_json`: `json.loads`, the value tagged as `PyValue` (`{t, v}`, an int a BigInt, a dict a Map in the dict's order), a refusal `PyJSONDecodeError` (a JS Error) with CPython's message; a text nested past 512 (`_PARSE_JSON_DEPTH`, counted as `JSON.parse` nests, found without recursing) the RangeError `Maximum call stack size exceeded` (J89-5e), and `json.loads`'s `RecursionError` the same RangeError as the backstop (J89-5d) | Python is the reference: pyjson.ts is the port of CPython's json module. The RangeError is what the recursive `parseJson` throws past its stack, so a compiled `catch` sees it as it sees Node's (J89-5d, ruled: a crash is a bug). The depth is Python's own because CPython's moves with the version (3.11: the recursion limit less the caller's frames, ~980; 3.12 and 3.13: ~9,994; 3.14: none) (J89-5e, ruled: the answer must not depend on it); between 512 and Node's stack the two differed by ruling until #316 J103-A3 (F11), which made Node's `parseJson` stop at the same 512 (`PARSE_JSON_DEPTH`, `jsondepth.ts`), so the two now agree past it (docs/porting.md). Checked against 3.11's `json.loads` with the recursion limit set to read exactly 512: 20,000 seeded texts, 0 differences in outcome but the 31 where 3.11 itself raised `RecursionError` building a decode error within two frames of its limit (the texts are malformed no deeper than 512, and `parse_json` refuses them with `json.loads`'s message) |
| `dumpJson` (`pyjson.ts`) | `dump_json`: `json.dumps` of the untagged value with `indent`, `sort_keys`, `ensure_ascii`, `separators`; any other option refused | Python is the reference, as above; the hand-written queries module wrote the sidecar with `hotindex.dumps`, which is this call |
| `encodeBasestringAscii` (`pyjson.ts`) | `json.encoder.encode_basestring_ascii` | Python is the reference: its doc comment names `py_encode_basestring_ascii` |
| `sha16` (`storage/hotindex.ts`) | **RETIRED by J90-2 (#316 G4):** compiled (`from .hotindex import sha16`), its realpath the `nodeRealpath` adapter row (*J90-2 rules*); was `bantamkit.storage.hotindex.sha16` | the same TypeScript, compiled |
| `pyDecodeUtf8` (`memory/pyfs.ts`) | `bytes.decode('utf-8')`, strict, BOM kept; a refusal `PyUnicodeDecodeError` with CPython's message | Python is the reference: its doc comment, measured over 64,028,929 sequences |
| `fs.writeFileSync(path, string, 'utf8')` | opened `w` (O_TRUNC, O_CREAT, O_WRONLY, mode 0o666, binary), every byte of Node's UTF-8 (a lone surrogate U+FFFD) written, closed; a Buffer, another encoding or an options object refused | Node builtin; the flags and mode `Path.write_text` opened with |
| `createHash('sha1')`, `hash.update(buffer)` (the `createHash` / `Hash` rows, widened) | `hashlib.sha1`; a Buffer's bytes hashed as they are | Node builtin |

Measured against Node v26.13.0 (runtime-ts's own `dist/pyjson.js`): a seeded fuzz of 20,000 JSON
texts (repeated keys, code-point key order, ints past 2^64, `-0`, `1e400`, `NaN`, escaped lone
surrogates, a BOM, 15% mutated so 6,262 of them refuse) through `parseJson` and `dumpJson` under
four option sets, and 20,000 strings through `encodeBasestringAscii`: 0 differences, the refusal
messages included. Red under a mutation that reads an integral float as an int (1,180
differences). The adapters' pinned answers are `g3_store.rs`
`j89_5a_queries_adapters_answer_like_node`, with each refusal above.

TS refactors (Node's answers unchanged, `npm test` green; each only on a path Node's speed does not
measure apart from the save it sits in):
- `SidecarWriteError` names itself with a class field, `override name = 'SidecarWriteError'`, not
  a constructor: the same own, writable, enumerable `name` (property descriptors compared in Node).
- `CountsView`'s parameter property is a declared field assigned in the constructor.
- `doc['facts']` (twice) is read through `const top: JsonTop = doc as JsonTop`, a type whose
  `facts` is JSON data, so the read is a field read, not `MemoryStore.facts` (J89-4a's clash ruling).
- `[n, [dl, c]]` (a for-of head and an arrow parameter) is `[n, row]` with `row[0]` / `row[1]`;
  `dumpTermsSlow`'s `.flatMap` (outside the subset, met once the pattern compiled) is a loop.
- `writeEntries` builds the merged `facts` Map anew instead of `Map.delete`: the sidecar is written
  with sorted keys, so the order the names are held in never reaches its bytes.
- `writeEntries`'s `String((e as Error).message)` is `pyOSErrorText(...)` of the `PyOSError` the
  failure is (`asPyOSError`), so the message is CPython's `str(e)` on both sides. No caller reads
  it: Node's component answers `WRITE_FAILED`, and the Python shim restates the error as the
  `OSError` component.py catches.

## J89-5b rules (#316 G3 U3: `memory/layers.ts` generated, the config read kept on PyYAML)

`layers.ts` joins the G1/G2/G3 call and is shipped as `_generated/layers.py` (the shim is
`bantamkit.memory.layers`). No construct and no runtime helper was added: nine adapter rows and
three TS refactors.

**J103-B2 (owner ruling R5, 2026-12-11): the config reader IS compiled now.** `grantconfig.ts` is in
the G1-G4 call beside layers.ts; the two rows below are RETIRED (adapters 106/107, `yaml.safe_load`),
and its one import outside the call, `resolveImplicitTag`, is a row onto the compiled codec
(`_generated/pyyaml.py`). No rule was added: three TS rewrites with Node's answers unchanged (a
`trimEnd()` as `/^---\s*$/`, a `\s` inside a class spelled out with `\x0b` / `\x0c`, and the flow
sequence read in one pass instead of by recursion; 763,330 old/new Node calls equal but 3, where
the old reader overflowed Node's stack). `pyExpanduser`'s row refuses `~<another user>` with
CPython's unknown-user `RuntimeError`, as Node (J102-A F19). The text that follows is the J89-5b
state, kept as the record.

**WAS (J89-5b to J103-B2): the config reader is not compiled, by ruling.** J89-5 stopped on it: layers.ts read `config.yaml`
with its own reduction of `yaml.safe_load`, so compiling it would have moved Python off PyYAML. The
orchestrator ruled option (b): Python keeps PyYAML for the config, as #315's owner ruling kept it
for fact files. The reader (`firstTokenTab`, `parseConfigDocument` and their helpers) moved, byte
for byte, into `runtime-ts/src/memory/grantconfig.ts`, which is not in the call; layers.ts imports
the two functions, and those imports are adapter rows onto PyYAML. Where the two readers answer a
document differently the difference is ruled (`docs/porting.md`, `RULED: config outside the
reader's language — ...` in `--suite recall-strings`).

| TypeScript | Python | Why it is the same function |
|---|---|---|
| ~~`firstTokenTab` (`memory/grantconfig.ts`)~~ RETIRED (J103-B2: compiled) | WAS: `yaml.safe_load(text)` (one load per text, shared with the next row); the 1-based `[line, column]` of the mark of a `ScannerError` whose problem is exactly `found character '\t' that cannot start any token`, else null; since J89-5d a `ValueError` (a scalar PyYAML resolves but cannot construct) or `RecursionError` from the load is held for the next row, not raised | Python is the reference (the ruling): it is the reference's `_token_tab`. Until J89-5d a non-YAML error left `loadGrants` raw from here, as it left `load_grants`; J89-5d ruled that a crash is a bug, so it is refused by name instead |
| ~~`parseConfigDocument` (`memory/grantconfig.ts`)~~ RETIRED (J103-B2: compiled) | WAS: `yaml.safe_load(text)` converted: `None` `{kind: 'null'}`; a dict `{kind: 'mapping', entries}`, a Map of its `str` keys only (`data.get('extra_stores')` matches no other); a list entry `{kind: 'seq', items}`, each `str` item `{kind: 'str', value}` and any other `{kind: 'other', value: null}`; any other entry or document `{kind: 'other'...}`; a `yaml.YAMLError` a `_JsError` with `str(e)`; since J89-5d a held `ValueError` a `_JsError` with `str(e)`, a held `RecursionError` one with `the document is nested too deeply to read`, and a `str` item holding NUL `{kind: 'other'}` (a NUL names no path, so the list is not of paths) | Python is the reference: the compiled validator asks exactly the reference's questions (`is None`, `isinstance(dict)`, `isinstance(list)`, `all(isinstance(p, str))`) of the converted value, and interpolates `str(e)` as `{e}` |
| `pyIsFile`, `pyResolve`, `pyStatIsDir`, `pyCwd`, `pyExpanduser`, `pyIsAbsolute` (`memory/pyfs.ts`) | `Path.is_file()`, `str(Path.resolve())`, `S_ISDIR(os.stat().st_mode)`, `str(Path.cwd())`, `str(Path.expanduser())`, `PurePath.is_absolute()`, of the path as given (no `_store_path`: the reference called pathlib on it directly, so a NUL in a granted path is still CPython's `ValueError` from `resolve`) | Python is the reference: each is the pathlib call its doc comment names |
| `pyRepr` (`memory/pyfs.ts`) | `py_repr` (the J87-3 row) | pyfs.ts re-exports pysem.ts's `pyRepr` |

Measured: `g3_store.rs` `j89_5b_layers_adapters_answer_like_the_reference` (the #158 tab positions
equal to Node's `firstTokenTab`; the document shapes; the `ValueError`; the pyfs rows equal to
Node's `pyfs.ts` over one bed; a non-string refused). A 59-document battery of YAML features
(anchors, aliases, merge keys, tags, directives, multi-document streams, block and folded scalars,
flow mappings, escapes, a BOM, a NUL, an impossible timestamp, deep nesting) gave byte-identical
`load_grants` answers on the generated Python and on the hand-written module of `32831cff`.

TS refactors (Node's answers unchanged, `npm test` green):
- the reader moved to `grantconfig.ts` (above);
- `data.entries` is read through `const mapping: ConfigMapping = data`, a local interface whose
  `entries` is a data field (J87-12), not `Map.prototype.entries`;
- `e.strerror` (twice) is `pyOSErrorStrerror(e)` and the read failure's `e.message` is
  `pyOSErrorText(e)` for a `PyOSError` (J89-4b): CPython's `strerror` and `str(e)` on both sides.

## J89-5c rules (#316 G3 U3: `memory/dream.ts` generated)

`dream.ts` joins the G1/G2/G3 call and is shipped as `_generated/dream.py` (the shim is
`bantamkit.memory.dream`). J89-5's census counted **25 refusals**; J89-5c leaves **0**: one runtime
extension (G3-29, a construct the compiler accepted and the runtime refused, found by running the
compiled dream), six adapter rows, and TS refactors whose Node answers are unchanged.

| # | Rule | Status | Pinned by (`tests/`) |
|---|---|---|---|
| G3-29 | `s.split(re)` -> `_js_split_regex`: ECMA-262's `RegExp.prototype[@@split]` with no limit over UTF-16 code units (an empty match where the last piece ended moves on one unit; a match starting at the end is not taken; captures join the result, `undefined` when they took no part; `''` is `[]` when the splitter matches it; a `g` flag changes nothing). A limit stays refused at compile time; a receiver that is not a string is refused at run time | extended (the string-separator row) | `g3_store.rs` `j89_5c_split_by_a_regex_answers_like_node` (`tests/fixtures/j89_5c_probe.ts`: 13 splitters incl. an empty-matching one, captures, `^`, `$`, a lookbehind, `\b`, lone surrogate halves, a `g` regex, x 18 subjects incl. `''`, astral and lone halves; and `fuzz(20000)`, 20,000 seeded strings, digest 545608662 as Node printed it); `j89_5c_split_with_a_limit_is_refused`. Four runtime mutants each turn it red (an empty match moving two units, captures dropped, a match at the end taken, `''` always `['']`) |

**The 25 refusals, and where each went.**
- The 4 `pysem` imports (`pyCaseless`, `PY_WORD_CLASS`, `PY_WS`, `PY_WS_CLASS`), the 6 `new RegExp(..., 'u'|'gu')`,
  `matchAll` (2), `match.index`, and `groups['count']` (the name clash with `NativeStore.count()`):
  every pattern dream.ts built at run time from CPython's classes moved, byte for byte, into
  `runtime-ts/src/memory/dreamre.ts`, which is not in the call (as `pySearchWord` moved to pysem in
  J89-4a and the config reader to `grantconfig.ts` in J89-5b). dream.ts imports four scans from it,
  each a port of a `dream.py` pattern, so each is an adapter onto that CPython pattern (below). The
  relative scan hands back each match's `lead` (the body from the previous match's end to its own)
  and a `tail`, so no string position crosses the seam (a UTF-16 unit in Node, a code point in
  CPython), and the count group is a field named `digits`: the clash is gone without a rename.
- `/\p{Nd}/u` (`pyIntDigits`) and the 8 constructs of `formatFixed3` (`Object.is(x, -0)`,
  `DataView`, `setFloat64`, `getBigUint64`, BigInt `&` x2, `|`, `<<=`): both functions moved to
  `dreamre.ts` and are adapters; dream.ts re-exports them (`import` + `export { ... }`), so Node's
  public surface (`index.ts`, `dream.test.mjs`) is unchanged. The compiled dream never calls
  `formatFixed3` (component.ts prints with it).
- `/^[A-Za-z][A-Za-z0-9 ._'()\[\]-]*$/u` (`SUBJECT_OK`): the `u` flag dropped. Every atom is one ASCII
  character and nothing reads a surrogate, so the flag changed nothing; it now lowers as any literal.
- `.flatMap` (`superseded`): a loop pushing each merge's records. `consumed.map(pyHashKey)`: an
  inline arrow.

**Found by running the compiled dream, not by the census.** `store.internals()` answers an object
of arrow functions; `projectInner.facts()` lowered to `_js_invoke` (a compiled class declares
`facts`, `factPath`, `indexLine`, `writeFact`, `rebuildIndex`, `afterWrite`), which refuses a dict
at run time. dream.ts now destructures `internals()` into locals and calls each as a function (arrow
functions have no `this`, so Node's answers are unchanged). And `normalised.split(BLOCK_SPLIT)`
compiled and was refused at run time (G3-29 above).

### Adapters (J89-5c, #316 G3 U3: the dream)

| TypeScript (`memory/dreamre.ts`) | Python | Why it is the same function |
|---|---|---|
| `pyRelativeScan` | `dream.py`'s `_RELATIVE.finditer(body)` (`re.IGNORECASE`), with `_STAMPED.match(body, end)` per match; `{lead, term, stamped, simple, now, digits, unit}` per match and the rest as `tail` | Python is the reference: the TypeScript is a port of those two patterns (dream.ts's header measured `\s`, `\d`, `\b`, `.` and the case folding) |
| `pyUnresolvedTerms` | `[m.group(0) for m in _UNRESOLVED.finditer(body)]` | the port of `_UNRESOLVED` |
| `pySlotGroups` | `_SLOT.match(_BULLET.sub('', text))` as `[subject, value]` or `null` | the port of `_SLOT` and `_BULLET` |
| `pySubSpaces` | `re.sub(r'\s+', ' ', text)` | the call `collapse` made |
| `pyIntDigits` | `int(text)` as a double (infinity past the largest); since J89-5d a run of decimal digits past CPython's 4,300-digit limit is read without it (leading zeros dropped, more than 400 digits left infinity), the limit itself untouched | the call `_resolve` made; the limit case takes Node's answer (J89-5d, ruled: a crash is a bug) |
| `formatFixed3` | `format(x, '.3f')`, no sign on a value that rounds to zero; `inf`, `-inf`, `nan` | `f"{x:.3f}"`, round half to even on the exact binary value |

The patterns are `dream.py`'s own: compared with the hand-written module's compiled `_RELATIVE`,
`_UNRESOLVED`, `_STAMPED`, `_BULLET` and `_SLOT`, `pattern` and `flags` equal on all five.

**Measured against Node v26.13.0 (Unicode 17.0) on CPython 3.12.13 (UCD 15.0.0), 2026-11-16.** A seeded
corpus (the dream suite's alphabet: the relative-date words, CPython's 29 `\s` codepoints and U+FEFF,
`ı`, `İ`, `ſ`, `K`, U+0345, astral and lone-surrogate characters, Nd digits of seven scripts incl.
the mathematical digits, stamps): 20,000 bodies through `pyRelativeScan`, `pyUnresolvedTerms` and
`pySubSpaces`, 20,000 lines through `pySlotGroups`, 20,000 Nd runs through `pyIntDigits`, 20,014
doubles through `formatFixed3` (random bit patterns, sixteenths, short decimals, ±0, subnormal,
±1e300, ±Infinity, NaN): **0 differences** on every scan and on `formatFixed3`; `pyIntDigits` 13,384
of 20,000, every one a run holding a digit of U+1D7D8..U+1D7FF and none without (node's walk back to
a block's zero reads those as 9: pinned `ruling: UNRULED DIVERGENCE` in `--suite dream`, unchanged by
generation). The same corpus with three Unicode 16 assignments added (U+10D40, U+10D49, U+1C89):
87 scan and 12 unresolved differences, every one in a body holding one of them (UCD skew, the
`docs/porting.md` class), 0 otherwise. The compiled functions over the Unicode 15 corpus
(`absolutise`, `collapse`, `blockKey`, `splitBlocks`, `mergeBodies`, `mergeDescriptions`,
`claimSlot`, 20,000 each, against Node): 0 differences.

TS refactors (Node's answers unchanged): Node's `dream.js` of 053569d5 and of this tree over the
same corpus (`absolutise`, `claimSlot`, `collapse`, `blockKey`, `splitBlocks`, `mergeBodies`,
`mergeDescriptions`, `pyIntDigits`, `formatFixed3`; 180,014 calls): 0 differences; `npm test`
2,460 pass, 0 fail, 47 skipped.

Runtime names added (1): `_js_split_regex`. G1, G2 and every G3 module recompile byte for byte.

## J89-6 rules (#316 G3 U4: `memory/component.ts` generated)

`component.ts` joins the G1/G2/G3 call and is shipped as `_generated/component.py` (the shim is
`bantamkit.memory.component`). The census (this unit's first compile) counted **82 refusals**, 81
in component.ts and one in tokenledger.ts that component.ts caused; J89-6 leaves **0**. No lowering
was added or changed: every refusal went to an adapter row or a TS refactor whose Node answers are
unchanged, and every module the call already compiled recompiles byte for byte.

**The 82 refusals, and where each went.**
- 26 imports of modules the call does not compile. `pyHome` (pyfs), `SKILL_LAYER`, `SkillStore`,
  `skillRoots`, `triggersEnabled` (skills), `loadSkill` (assets), `viaEnabled`, `viaLabel`,
  `viaPick` (touch/context), `resolve` (node:path): adapter rows onto the hand-written module each
  ports (below). `frame` (replynative) and `tokenizeLabel` (skilllabel): their one caller, `fire`,
  now calls skills.ts's `fireOn`, which makes the same three calls; one adapter row. `TouchGraph`,
  `TouchLog`, `FileSet`, `shortestSuffix`, `findRepo`, `lsFiles` and the `* as recallFileMod`
  namespace (its 9 member calls and `process.cwd()`): the repository half of `recallFile` moved
  statement for statement into recallfile.ts's `fileLinks`, which is not compiled; one adapter row,
  and two constant rows for the sentences component.ts still says (`QUERY_IGNORED`,
  `RECALL_NEEDS_QUERY_OR_FILE`). The `* as queriesMod` namespace (12 member reads): named imports
  of the compiled queries module. `dream as runDream`: the plain import (a module function and a
  method of one name do not meet in Python). `formatFixed3` from dream.js (a re-export ts2py does
  not follow): imported from dreamre.ts, its existing adapter row.
- `instanceof SkillStore` (3) and `isReadOnly`'s: skills.ts's `isSkillStore`, one adapter row
  (`isinstance` of the `SkillStore` adapter). `instanceof queriesMod.SidecarWriteError` (2): the
  compiled class, named.
- `...PROJECT_STORE` (2, an imported array ts2py cannot prove one): `STORE_PARTS`, its copy by
  `map`.
- `.findIndex` (2): a private `layerAt` loop. `.split(':', 1)[0]` (3): `layerKind`, `split(':')[0]`
  (the first piece is the same with or without a limit). Destructured arrow parameters in
  `forEach` (2, `[label]`, `[label, store, writable]`): counted loops.
- `Array.from(text)` (1): `[...text]` (both iterate code points).
- A property read of a name a compiled class declares as a method: `this.store.now()` (4,
  `now` is a field), `result.archived` (4, `MemoryStore.archived()`), `context?.weights` (1,
  `UsageLedger.weights()`): each read off a destructure, as J89-5c read `internals()`. The private
  `usage()` is `ledger()`: its name made tokenledger.ts's `message.usage` read as a method value
  (the 82nd refusal).
- `.toLowerCase()` of a name (`normalizeName`): not refused at compile time, but ts2py's lowering
  refused U+03A3 and the 55 code points CPython's and ICU's tables map apart at run time (J89-7
  narrowed that to a U+03A3 next to a code point the tables classify apart; J89-7b refuses none),
  and `ΣΟΦΟΣ` is a case the store suite pins. pysem.ts's `pyLower` (Node: `toLowerCase()`), an
  adapter onto `str.lower()`, the call `normalize_name` made, and since J89-7b onto the runtime's
  `_js_m_toLowerCase`: CPython 3.11-3.13's `str.lower()` keeps U+1C89 where Node lowers it.

### Adapters (J89-6, #316 G3 U4: the component)

| TypeScript | Python | Why it is the same function |
|---|---|---|
| `path.resolve` (node:path) | `path.posix.resolve` ported over `_normalize_string` (path_join's port); on win32 `path.win32.resolve` ported statement for statement (J93-RF, owner ruling 2026-11-29): UNC, rooted, drive-relative (the `=D:` per-drive working directory through `GetEnvironmentVariableW`, else the process's, else the drive root) and `\\?\` / `\\.\` device paths, 0 differences from Node v26.13.0 over a generated corpus run through the `_os` seam on macOS (`test_shiftwork.py::test_win32_resolve_answers_as_node_over_a_generated_corpus`; unmeasured on a Windows host; a device path then meets the `path.join` win32 subset in `repoRoot`, a known 1.0.0 limit in docs/porting.md) | Node builtin, reproduced; `sameDirectory`'s fallback and, since J93-4R, `shiftwork.ts`'s `repoRoot` (D2) are its callers |
| `pyHome` (pyfs.ts) | `str(Path.home())` | its doc comment |
| `pyLower` (pysem.ts) | `_js_m_toLowerCase` (J89-7b; `str.lower()` until then) | `normalize_name`'s call, as Node answers it on every CPython (`str.lower()` keeps U+1C89 on 3.11-3.13) |
| ~~`SKILL_LAYER`, `SkillStore`, `skillRoots`, `triggersEnabled` (skills.ts)~~ GENERATED since J94-6 (#316 G6): the component imports them from `_generated/skills.py`, compiled in the same call | was `bantamkit.memory.skills`' own, `SkillStore` with the TypeScript spelling of the seven methods called (`pool`, `candidates`, `lookup`, `count`, `archivedRecall`, `offer`, `resolve`) and `root`; facts and pools as the generated store's shapes | skills.ts is the port (`--suite skill-layer`) |
| ~~`isSkillStore` (skills.ts)~~ GENERATED since J94-6 | was `isinstance(store, SkillStore)` (the adapter) | `instanceof SkillStore` |
| ~~`fireOn` (skills.ts)~~ GENERATED since J94-6; its `frame` is the J94-6 row | was `SkillStore.fire(tokenize_label(frame(query)), shown, offer)` | the three calls `_fire` made |
| `loadSkill` (assets.ts) | `bantamkit.assets.load_skill` | assets.ts mirrors it |
| `viaEnabled`, `viaPick`, `viaLabel` (touch/context.ts) | `touch.context`'s three, a `Set` as a set, `(fact, path)` as an array | context.ts is the port |
| `fileLinks` (touch/recallfile.ts) | `current_cwd`, `find_repo`, `TouchGraph.load` over the Python layers, `ls_files`, `FileSet`, `recallfile`'s sentences, `shortest_suffix`, `history_line`, `linked_names`, in `recall_file`'s order | the repository half of `recall_file`, moved out of component.ts statement for statement |
| `QUERY_IGNORED`, `RECALL_NEEDS_QUERY_OR_FILE` (touch/recallfile.ts) | `touch.recallfile`'s | the same sentences |

**Measured against Node v26.13.0 on CPython 3.12.13, 2026-11-16.** `path_resolve` over 20,000
seeded argument lists (one to three paths of `a`, `b`, `.`, `..`, `...`, `.x`, `é`, an astral
character, a space, joined by `/`, `//` or nothing, half absolute) from one working directory:
**0 differences**. `normalize_name` (generated, through `pyLower`) over 20,000 seeded names from a
case-folding alphabet (`Σ`, `σ`, `ς` in every context, `İ`, `ß`, `ẞ`, `ǅ`, `Ǆ`, `K`, `Å`, `ﬃ`, a
Deseret capital, CPython's whitespace, a lone surrogate): **0 differences**; UCD-skew code points
were left out of the alphabet and keep the `docs/porting.md` class. `g3_store.rs`
`j89_6_component_adapters_answer_like_node` pins 19 `path.resolve` answers and five lowercases to
what Node printed, and the refusal of each on a non-string; `j89_6_component_compiles_with_the_g3_call`
the zero-refusal compile.

TS refactors (Node's answers unchanged): Node's `component.js` of 25a9fadc and of this tree over the
same seeded corpus (20,000 `normalizeName`, 200 `layerLabel`, 1,500 scenarios of 5 to 19 calls each
over `layered` / `layeredForEval` with and without a skill, a native directory and the trigger
switch — save, recall, recall-by-name, `includeArchived`, the outcome filter, queries, compact,
dream, inject, rank, accounting — and the store tree after each, then `recallFile` over a git bed
and a via admission; 41,166 records): **0 differences** once the three wall-clock fields that also
differ between two runs of one dist are masked (the hot index's meta file, a `layeredForEval`
ledger, a commit sha).

Runtime names added: 0. Adapter names added: 15.

## J90-2 rules (#316 G4: `storage/lock.ts` and `storage/hotindex.ts` generated)

`lock.ts` and `hotindex.ts` join the G1/G2/G3 call and ship as `_generated/lock.py` and
`_generated/hotindex.py` (the shims are `bantamkit.storage.lock` and `bantamkit.storage.hotindex`).
The `exclusive` / `LOCK_*` / `HotIndex` / `INDEX_DIR_ENV` / `DUPLICATE` / `sha16` adapter rows are
retired (above): every compiled importer (logsegment, queries, native, store) imports the compiled
modules. Two compile rules, one builtin method, five adapter rows and one widened, and TS refactors
for the rest; J86-R finding 3 and J89-4a's clash ruling are kept (a compiled class's method name is
still refused wherever a property of that name is read: the clashes are typed or renamed, below).

| Construct | Lowering | Why it is the same | Measurement |
|---|---|---|---|
| an IMPORT CYCLE between compiled modules of the call (`hotindex.ts` reads facts with `MemoryStore`'s reader and `store.ts` builds a `HotIndex`) | `lib.rs` builds the import graph of the call (value imports only: `compiled_imports`); an import whose target reaches back to the importer is written at the END of the Python module (`late_imports`, `# noqa: E402`), after every name of the module is bound, on both sides of the cycle | ES modules bind a cycle's names live; Python's `from .m import x` copies a value when it runs. With each side importing the other last, whichever module Python imports first is complete before the other asks it for a name, so every name is bound before any function of either runs. A name of the cycle read WHILE a module is executed (a module-level initializer: `module_eval_use`) is refused, since the other side may not have bound it; a base class is read then too, but an imported compiled class is never an `extends` target (only `Error` and the Error classes declared here or by an adapter are) | `g4.rs` `j90_2_an_import_cycle_imports_from_either_side` (Node: `[10,22,104,103,219]`, Python the same importing either module first), `j90_2_an_import_cycle_refuses_a_name_read_at_import`; both red with the cycle undetected (every import at the top) |
| `xs.every((x) => Number.isInteger(x))`, `xs.every((x) => typeof x === 'string')` (exactly that one-parameter arrow, `Number` the global) | `_js_every_integer(xs)` / `_js_every_string(xs)`: a list whose elements are all of exactly Python type `int` (`str`) answers true at C speed (`set(map(type, xs))`); any other list runs `Number.isInteger` (`typeof`) on each element, as the general `_js_m_every` with that callback does | a Python `int` in the runtime is always an integral JS number (`bool` is its own type, so it takes the per-element path), a `str` always a string; the callback has no side effect to keep. The hot index's shape checks ran 200,000 such callbacks per 20 recalls at 5,000 facts (the #204 bar) | `g4.rs` `j90_2_constructs_answer_like_node` (`everies`: 17 arrays, Node's 34 answers: `[]`, ints, `-0`, `1e21`, NaN, Infinity, 2**53+1, a bool, null, nested, strings with a null) |
| `JSON.parse` (`_js_json_parse`, runtime: a fast path) | an integer token is read by CPython's own `int` unless the text may hold one `int` would not read as JS does: `-0` or a run of 16 digits (2**53 has 16); then the per-token `_js_json_number`, as before. The test is two C-speed scans (`'-0' in text`, a 16-digit run after mapping every digit to `0`) and only then a token-shaped search (`[\[,:]\s*(-0|-?[1-9]\d{15})`, or at the start) | below 16 digits an integer token is exact both as a double and as a Python int, so `int(t)` IS `_js_json_number(t)`; a string that only looks like such a token sends the text the per-token way, never the reverse | `g4.rs` (`parses`: ten texts with `-0`, 15 to 20 digits, a string holding both, key order; `parseFuzz(20000)`: seeded texts of 1- to 22-digit tokens, signed, `-0`, in arrays, objects and strings, Node's digest `494242382`) |
| `new Map(entries)`, `Object.entries(o)`, `Object.keys(o)` (runtime: fast paths) | `_JsMap.__init__` sets a `[key, value]` list entry with a string key inline (a string is its own `_js_key`), anything else through `set`; `_js_own_keys` answers the insertion order at once when no key starts with an ASCII digit (an array index is a canonical decimal) and tests only the digit-led keys otherwise; `_js_object_entries` of a dict of string keys reads `o[k]` for each own key | the same entries, keys and order as before, without a call per entry (a 5,000-term shard is one `new Map(Object.entries(terms))`) | the `parses` / `parseFuzz` key order above; every suite that reads an index |
| `m.delete(k)` (a Map or a Set) | `_js_m_delete` -> `_JsMap.delete` / `_JsSet.delete`: whether the key was there, the entry dropped (a later `set` appends it at the end); anything else `_js_outside`. `delete` was already a method name (`JS_METHOD_NAMES`), so a read as a value stays refused | SameValueZero keys as `has`/`set` (`_js_key`). An iteration of the same Map or Set now skips an entry deleted before the loop reaches it and visits a value set meanwhile, as JS's iterator does (SUBSET.md, Known limits: an entry ADDED during the loop is still not visited) | `g4.rs` `j90_2_constructs_answer_like_node` (the probe's `deletes`: Node's answers, the visited entry deleted as `patch` does, a later one deleted and one set before they are reached); `j90_2_delete_is_a_map_or_set_method_only` |

| TypeScript | Python | Why it is the same function |
|---|---|---|
| `performance.now()` (Node global) | `time.monotonic() * 1000` (`performance_now`) | a monotonic millisecond clock read only as the difference of two readings (lock.ts's deadline, J90-1F); the reference's lock read `time.monotonic()` |
| `nodeRealpath` (`storage/realpath.ts`, new: hotindex.ts's `realpath` moved out unchanged) | **since J90-3 (the orchestrator's ruling: Node's answer):** `nodeRealpath` statement for statement: `path.resolve` (`path_resolve`), then `realpath(3)` through ctypes (libuv's `uv_fs_realpath`; `os.path.realpath(strict=True)` where ctypes is missing, and on Windows, where both are `GetFinalPathNameByHandleW`), the answer decoded as Node decodes a name; where it throws, the parent resolved the same way joined with the name as spelled. J90-2 had `os.path.realpath`, which followed a DANGLING symlink to its missing target (J90-2 found it, `docs/porting.md`) and kept a case-folded macOS name as spelled where `realpath(3)` answers the filesystem's spelling | Node's function, ported; `g4b.rs` `j90_3_builtins_answer_like_node` (a dangling link, a path below one, a live link, `..` through a link, a missing tail: Node's answers; red with `os.path.realpath`); `--suite storage-index` (`J90-3 a source through a dangling symlink`, `below`, `spelled in another case`, each with a literal per side; the six red on 743b54b9's adapter) |
| `dumpJsValue` (`pyjson.ts`, new: hotindex.ts's `toPy` + `dumpJson` moved there unchanged) | `dump_js_value`: `json.dumps` of the value as `fromJs` reads it (`_lifted`): a number that is `Number.isSafeInteger` and not -0 an int, any other a float; a Map or a plain object a dict keyed by `String(key)` in `Object.entries` order; an array a list; null and undefined None; a BigInt an int; anything else refused; `floatKey` of a top-level plain object holding a number written as a float | `dumpJson` is `json.dumps` (its row above); the adapter skips building the tagged tree. `g4.rs` holds it to Node over the probe's 37 values two ways and a 20,000-value seeded fuzz (nested lists, plain objects with integer-like keys, Maps with number keys, -0, 2**53, 1e21, NaN, astral and lone-surrogate strings): Node's digest `896189796`; `--suite storage-index` compares every index file byte for byte |
| `extractRefs`, `factRefs` (`touch/refs.ts`) | `bantamkit.touch.refs.extract_refs` / `fact_refs` | Python is the reference: refs.ts is the port (#200; `--suite touch-refs`), the functions the reference's index called |
| `parseNative`'s `meta` (the row above, widened) | **RETIRED with the row above (J103-B1). WAS:** `hotindex._secondary`'s read of the native frontmatter (`load_frontmatter`, `{}` where it refuses or reads no mapping), each mapping a dict of its text keys, each list a list, each string or null itself and any other scalar opaque (`factcodec._Opaque`: not a string to `strList`, its `str()` to `pyText`); `{}` when the frontmatter names no `tags` / `links` line (the TypeScript reads `meta` only then) | what the reference's index read a native file's `links` and `tags` with, so `[str(x) for x in links]` and `_str_list(tags)` are what the compiled `fl.map(pyText)` and `strList` read; `--suite storage-index` (`native: read-only, the native shape and its refusals`, links and tags nested under `metadata:`), and the #228 ruling stays green |

TS refactors (Node's answers unchanged; `npm test` 2,460 of 2,460 and every Node side of the suites
below unchanged):
- hotindex.ts: `parseNative` / `parseNativeFront` / `outdentSequences` moved to `nativefact.ts` and
  `realpath` to `realpath.ts` (both adapters, above), `toPy` to `pyjson.ts` (`dumpJsValue`); the
  `IndexData` raw-or-derived fields split (`dfRaw`, `lensRaw`, `tailBytes`, `tailObj`) so no field
  is tested with `instanceof Map` / `Buffer.isBuffer`; reads of a field a `HotIndex` method also
  names (`docs`, `cols`, `df`, `avgdl`, `lens`, `lensTotal`, `postings`) through typed bindings
  (`IndexData`, `HeadParts`, `ShardPrints`, `TailParts`; J89-5's declared-type rule), and
  `size()` renamed `docCount()` (J89-4a's ruling: every Map's `.size` is a read of that name; the
  Python shim keeps `size()`); `ageS` as arithmetic (`daysFromCivil`; the old `Date.UTC` /
  `getUTC*` round trip answered exactly this on 760,087 stamps at five clocks); `/^…/m` regexes
  spelled `(?:^|[\n\r\u2028\u2029])…` (the same `test` on every string); `matchAll` over the
  wiki-link regex as `match` with `g` and the brackets sliced off; `forEach`-in-a-loop,
  `Array.from({length})`, nested destructuring, object rest, `??=`, assignment in an expression and
  `x! += 1` spelled out; `basename(p, '.json')` as `basename(p).slice(0, -5)` (the path is always
  `<sha16>.json`); `e instanceof Error && 'code' in e` as `typeof e.code === 'string'` (a compiled
  catch of an fs error holds CPython's `OSError`, whose `code` it reads as Node's; the same test on
  everything that block throws); a `PyOSError`'s message through `pyOSErrorText` (J89-4b).
- lock.ts: `exclusive` split into `acquireLock` / `releaseLock` (exported), which it calls, so the
  Python shim's context manager runs the same loop.
- store.ts: `factPaths` / `readFact` no longer `private` (the index called them through `['…']`);
  two `Pool` reads typed. component.ts: one callback parameter typed `(i: number, p: Pool)`.

Runtime names added: 3 (`_js_m_delete`, `_js_every_integer`, `_js_every_string`) and the private
constants of the fast paths. Adapter names added: 5 (`performance_now`,
`node_realpath`, `dump_js_value`, `extract_refs`, `fact_refs`); retired: 3 (`exclusive`, `HotIndex`,
`sha16`) and the lazy constants `LOCK_*`, `INDEX_DIR_ENV`, `DUPLICATE`.


## J90-3 rules (#316 G4: `storage/coldindex.ts`, `storage/retention.ts`, `storage/tiers.ts`, `storage/index.ts` generated)

The four modules join the G1/G2/G3/G4 call and ship as `_generated/coldindex.py`,
`_generated/retention.py`, `_generated/tiers.py` and `_generated/index.py` (the shims are
`bantamkit.storage.coldindex`, `.retention`, `.tiers`; the package file `bantamkit/storage/__init__.py`
stays hand-written over the shims, and `_generated/index.py` is the re-export table compiled, held by
the F4 compare). `storage/retention-child.ts` is NOT generated: it is the Node child's entry script
(a hyphenated module name and a top-level `await`), and its Python counterpart is the shim's
`python -m bantamkit.storage.retention` entry. The `ColdIndex` / `ColdIndexError` adapter rows are
retired (above); no "#316 G4 not generated" row remains.

| Construct | Lowering | Why it is the same | Measurement |
|---|---|---|---|
| a RE-EXPORT, `export { a, type T } from './m.js'` | each value name imported as `import { a }` would be (a compiled module of the call, late in a cycle, or an adapter row) and exported; a type dropped; a renamed re-export, `export *` and an unknown name refused | an ES re-export binds the same live binding an import does; the Python name is the one the import would bind | `g4b.rs` `j90_3_a_re_export_binds_what_an_import_would` (red when the names are not exported), `j90_3_re_export_and_namespace_refusals` |
| `path.sep` (a namespace member that is an adapter `Constant` row) | the row's Python name | the platform's separator, as `os.name` says which `path` Node's is | `g4b.rs` (`/` on POSIX) |
| `buf.equals(other)` | `_js_m_equals`: `bytes(a) == bytes(b)`; anything but two Buffers refused | Buffer.prototype.equals compares the bytes | `g4b.rs` probe (three pairs; red when it answers true always) |
| `buf.toString('base64')` | `base64.b64encode` | RFC 4648 with padding is Node's `base64` | `g4b.rs` probe (four strings incl. an astral one and a NUL; red without padding) |
| `_js_code_units` (runtime: a fast path) | a string longer than `_JS_UNITS_LONGEST` (65,536) is held by identity, the last one only, as `(text, units)` replaced whole | a str is immutable, so the same object has the same units; nothing else changes. Before it, a loop over one long text that is not ASCII (`charCodeAt` / `slice` at every index: the tokenizer over an archived job's text) rescanned the whole text at every call: quadratic, shared with 743b54b9 (a 640 KB real job did not finish in 120 s there; 0.93 s here) | `g4b.rs` `longScan(200000)`: every unit of a 200,000-character non-ASCII string through `charCodeAt` and `slice`, Node's digest `282233859`; without the fast path the test ran past 150 s and was killed |

| TypeScript | Python | Why it is the same function |
|---|---|---|
| `unlinkSync`, `rmdirSync` (`node:fs`) | `os.unlink` / `os.rmdir` of the path as `_node_path` hands it over | the syscalls Node's binding makes (`g4b.rs`: ENOENT, ENOTEMPTY, ENOTDIR, a removal; red when either is changed) |
| `lstatSync(p, {bigint: true})` (widened) | `BigIntStats` of `os.lstat`, as `statSync`'s row | (`g4b.rs`: `typeof mtimeNs` `bigint`, a link's type; red with the option ignored) |
| `path.relative` (`node:path`) | `path.posix.relative` ported statement for statement over `_posix_resolve`; on Windows `ntpath.relpath` (the same path for a `to` under `from`, the one shape compiled code passes; unmeasured on Windows) | `g4b.rs` `relFuzz(20000)`: seeded absolute paths over `..`, `.`, empty, non-ASCII and astral parts, Node's digest `499719387`; red with `os.path.relpath` |
| `path.join` of `undefined` / `null` (widened) | Node's `validateString` TypeError (`code` ERR_INVALID_ARG_TYPE, `The "path" argument must be of type string. Received undefined`), which a compiled `catch` sees; any other non-string stays a subset refusal | retention.ts joins a cold-index doc's `file`, which a doc may lack (J90-1F #13/#14: `runRetention` goes on, `searchArchived` raises) — `g4b.rs` (both messages); `--suite storage-retention` (`a doc with no file`) |
| `coldFs` (`storage/coldfs.ts`, new: coldindex.ts's object moved out unchanged) | one object whose `readFileSync(p)` is the builtin `open(p, encoding="utf-8").read()` (`_store_path`; a decode failure `PyUnicodeDecodeError`) | Python is the reference: its `_read_json` read, which `pyReadText` ports; `open` is looked up when called, so `test_storage_coldindex.py`'s `builtins.open` spy still counts every shard read (unchanged test). `ImportedClass(["readFileSync"])`: the method dispatches in coldindex.ts only |
| `coldErrorText` (`storage/coldfs.ts`, new: coldindex.ts's `errMessage`) | `str(e)` | Python is the reference (`f"... unreadable: {e}"`); an OSError and a strict-UTF-8 refusal are worded alike on both sides (pinned, `--suite storage-cold`). A JSON syntax error never reaches it since J90-3F: `coldindex.ts` throws its own `COLD_NOT_JSON` (`the file is not JSON`) on both sides; until then it was V8's wording on Node and CPython's `json` here, pinned `ruling: UNRULED DIVERGENCE (J90-3)` |
| `retentionFs` (`storage/retentionfs.ts`, new: retention.ts's object and `fsyncDir` moved out unchanged) | one object: `writeArchive(target, data)` is the reference's `_write_archive` (`gzip_sync(data)` made before the temp is opened since J90-3F, as Node's; temp, write, `os.fsync`, `os.replace`, the directory fsynced on POSIX, the temp removed on a failure); `syncs` counts | Python is the reference; `os.*` looked up when called (`test_the_archive_reaches_the_disk_before_any_original_is_deleted` patches `os.fsync` / `os.unlink`, unchanged). Three Python tests that swapped `_write_archive` swap `retention_fs.writeArchive`, as Node's tests swap `retentionFs.writeArchive` |
| `spawnRetentionChild` (`storage/retentionspawn.ts`, new: maybeSpawn's spawn, `import.meta` and `CHILD` moved out unchanged) | `subprocess.Popen([sys.executable, "-m", "bantamkit.storage.retention", cwd, home])`, stdio to the null device, a new session (POSIX) or a detached process group (Windows); False on any failure | Python is the reference: each runtime starts its own child, which claims the day and runs the same sweep (`test_the_spawned_child_runs_detached_against_the_given_home` and its Node twin) |
| `touchReducer` (`touch/log.ts`) | `touch.log.touch_reducer` | Python is the reference (#200; `--suite touch-log`) |
| `nativeMemoryDir` (`hookadapter.ts`; row gone in J95-6: `hooknative.ts` is compiled in the call), `hasBantamkitHooks` (`hostinstall.ts`) | `hookadapter.native_memory_dir`, `hostinstall.has_bantamkit_hooks(Path(p))` | Python is the reference: the probes the reference's tiers called (`--suite storage-tiers`, `hooks`, `install`) |
| `process.cwd()` (Node global) | `os.getcwd()` (a deleted directory FileNotFoundError, which a compiled `catch` sees) | the reference's `current_cwd` |

**The child's async half stays in Node.** `childMain` awaited the experience miner (`skillmine`'s
`daily` may draft through an endpoint) after a dynamic `import()`. retention.ts keeps the sweep half,
`childSweep(argv, now)` (claim the day under the lock, run, record; the stamp when the audit is to run,
else `null`), which is compiled; `storage/retentionmain.ts` (new, NOT compiled) holds the async
`childMain`: `childSweep`, then `skillreport.daily` and the miner, inside the `try` the old function
had (a throw in the sweep half skipped the audit, as `null` does). `retention-child.ts` imports it.
The Python shim's `child_main` is the same two halves, the second synchronous (`skillreport.daily`,
`skillmine.daily`, `except OSError` as the reference had). No `async` / `await` / `import()` is
lowered.
Since J94-9 (#316 G6) the shim's second half calls the generated `skillreport.daily`
(`bantamkit/_generated/skillreport.py`, through the `bantamkit.skillreport` shim's name, which a
test replaces) with the two argv strings, as `retentionmain.ts` calls `skillreport.ts`'s; `skillmine.daily` stays the shim's (its drafter half is awaited on Node).

TS refactors (Node's answers unchanged; `npm test` and every Node side of the suites unchanged):
- coldindex.ts: `ColdIndex.add` renamed `addDocs` (J89-4a's clash rule: an exported compiled class's
  `add` would make every `Set.add` of the call a run-time dispatch; it removed four the J89-4a
  adapter row had caused in the store); reads of `segments` / `docs` / `id` / `terms` through a typed
  `JsonTop` binding (J89-5); the manifest-entry test as `isSegment`; `Object.values(terms).every(isRows)`
  as `Object.keys(terms).every((k) => isRows(terms[k]))` (an own data property either way);
  `Array.from({length})` and assignment-in-an-expression spelled out; `e instanceof Error && e.code ===
  'ENOENT'` as `e.code === 'ENOENT'` (only a failed read carries a `code`; a compiled catch holds
  CPython's OSError, no JS `Error`). The Python surface keeps `add` (`bantamkit.storage.coldindex`).
- retention.ts: `parseNow` as arithmetic (`daysFromCivil`, exported from hotindex.ts unchanged; the
  old `setUTCFullYear` / `getUTC*` round trip answered exactly the range test: 1,246,410 inputs
  through 743b54b9's `dist` and this tree's, 0 differences, value or refusal sentence: over 41
  years (0000, 0001, 0002, 0099, 0100, 1600, 1700, 1900, 1969, 1970, 1999, 2000, 2001, 2004, 2023,
  2024, 2026, 2100, 2400, 9999 and 21 seeded), every month x day `00`..`99` at two times, every hour
  x minute `00`..`99`, every second `00`..`99` with four fractions, and ten malformed values); the three `[\s\S]` regexes as
  `startsWith` / `endsWith` / length tests (`isLedger`, `checkpointJob`, `isTopCheckpoint`; the
  regex and the function gave the same answer on 300,000 seeded names built from the patterns'
  own pieces, line terminators and astral characters); the fold callbacks made in a loop as a word per log (`hook`,
  `usage`, `touch`, `none`) and `foldUsage`; `compactCold`'s per-index callbacks as `[dir, sub]` held
  in the loop and `keepUnder(dir, sub)` (the same `path.join` arguments); `.map(Number)` and the
  `childMain` split above.
- tiers.ts: `import fs from` / `import path from` as namespace imports; one nested destructuring
  spelled out.
- index.ts: `coldFs` re-exported from `coldfs.ts`.


## J90-P4 rules (#316 G4: the last speed gap, and one adapter divergence)

**A divergence found and fixed: `Stats.ino`.** `hotindex.ts` keys its held head on
`${st.mtimeNs}:${st.size}:${st.ino}`. Neither adapter `Stats` nor `BigIntStats` carried `ino`, and a
read of a member an adapter object does not list answers `undefined`, so the generated Python keyed
the head on mtime and size alone: a head renamed over by one of the same mtime and size stayed held
on Python and was reloaded on Node (and on the hand-written 9c6bc181, which used `st_ino`). Both
classes now carry it, Node's way: the BigInt form `st_ino` exactly, the number form `_js_num(st_ino)`
(a double, as libuv's `ino` is one past 2^53). Red before the fix: `tests/j90p4.rs`
`stats_carry_node_s_ino` (Python printed `undefined:undefined:undefined:undefined`),
`runtime-py/tests/test_storage_hotindex.py` and its Node twin
`a head replaced with the same mtime and size is reloaded` (Python answered the old description on
efda7291). No other `fs.Stats` member is read by compiled code (`grep` of runtime-ts/src).

| Change | Why it is the same answer | Measurement |
|---|---|---|
| `shardOf` memoized (hotindex.ts: a module `Map`, replaced by an empty one at 4,096 terms) | a pure function of the term | lookup of six terms 13.2 -> 9.6 us (Python), the hash alone 4.0 -> 0.4 us |
| `removeStaleTemps` drops every name but `*.tmp` before the sort (lock.ts) | `tempBase` answers `null` for any other name, so the same names are visited in the same order | the sweep of a 462-file index directory x14: 3.6 -> 2.4 ms |
| `statListing` states a native `*.md` once (`mdPaths`; a non-file skipped off that stat) where `listing` stated it for `isFile` and `statListing` again | the same `statSync` (symlinks followed) answers both questions | x14 sources: 6.2 -> 4.4 ms |
| `readdir_sync` (adapter): an all-ASCII listing returned as `os.listdir(str)` gives it | an ASCII byte is itself under UTF-8 with `replace` and under the filesystem encoding | — |
| `Stats` / `BigIntStats` fields set through `__dict__.update` (adapter) | the instance is not frozen while it is made, so `__setattr__`'s test has nothing to refuse | the constructor's share of `stat_sync` (2.0 us) |
| `_js_int_to_radix` base 10 is `str(int)` below 10^4000 (runtime) | the loop's digits; CPython's digit cap is far above | a BigInt mtime's `toString()` |
| `_js_m_endsWith` two ASCII `str`s first; `_JsSet` of a list of `str`s at once (runtime) | each the branch below's answer for exactly those types | — |

Measured and NOT taken: lowering a fresh local `Map`'s `get` / `set` inline
(`m._entries.get(k, _JS_UNDEFINED) if type(k) is str else ...`) in the cold query's row loop moved
20 queries' time 2.30 -> 2.23 ms (3%) in a hand-edited copy, and a faster `_lifted` (map/zip
instead of comprehensions) did not move the 14 heads' 2.7 ms at all: the keys are terms and names
read from JSON (unproven), so no Map fact or typed method body reaches the per-row helpers that are
the gap. See docs/porting.md (*J90-P4*) for the floor.

## J90-P5 rules (#316 G4: the adapter member audit; per-call shape guards in the adapters)

**Adapter members are audited, not assumed.** `Stats.ino` (J90-P4) hid because a read of a member
an adapter object does not list answers `undefined`. `--suite ts2py` now walks every property read
in the compiled sources with the TypeScript checker (`tools/conformance/lib/adaptermembers.mjs`),
keeps the reads whose member is declared OUTSIDE the compiled sources (2,254 on this tree), and
sorts each into a row: an adapter class (`Stats`, `BigIntStats`, `Hash`, `TextDecoder`, `Date`,
`SkillStore`, `coldFs`, `retentionFs`), whose `_js_own` must list the member; a dict an adapter or
shim builds (`parseNative`, `pyRelativeScan`, `parseConfigDocument`, `parseJson`, `fileLinks`,
the component's `_context_in`), which `ref/ts2py_ref.py` calls on sample inputs and whose dicts
must carry the member (matched on a discriminant such as `kind` / `t`); or a read the runtime
answers itself (a JS builtin, a module name the adapter table resolves at compile time, a Buffer
method, an exception's `code`). A read no row claims is red (`adapter/every read of an adapter
type has a row`), and so is a member a row's provider lacks. Today none is missing. Red proof (a
scratch worktree of this change): `ino` removed from `Stats` / `BigIntStats` as efda7291 had them
-> `adapter/BigIntStats provides every member compiled code reads (ino, isFile, mtimeNs, size)`
answers `["ino"]`; `meta` dropped from `parse_native`'s dict -> the `parse_native` row red.

**Per-call shape guards (adapters.py).** Each checks a value's shape once, at C speed, and hands
the value over as it is; anything that fails takes the general path, which is unchanged.

| Guard | Holds when | Otherwise |
|---|---|---|
| `_lift_values_same` in `_lifted` (`dumpJsValue`): a list, a plain dict, or a plain `_JsMap` (not a subclass, `_keys is None`, every key a `str`) handed to `json.dumps` unconverted (the Map as `dict(_entries)`) | every value, a level at a time over all values at once: a str / bool / None, a safe int, a list whose items all are, a dict whose keys are all `str`, none all digits (so `_js_own_keys` is its own order), and whose values all are | value by value, as before (`fromJs`): a float, `-0`, an unsafe int, a BigInt, `undefined`, a Map waiting to be settled or with a key that is not its own tag, an index-like key |
| `_hash_bytes` (`hash_hex`, `Hash.update`): any `str` hashed as its strict UTF-8 | the strict codec encodes it (it refuses exactly the surrogate code points, the only ones `_os_text` changes) | `_os_text`, then UTF-8 with surrogateescape, per character |
| `_os_text` / `_node_path` | as `_hash_bytes` | the per-character join |

Pinned in `tests/j90p5.rs`: `probe()` and `fuzz(3000)` of `tests/fixtures/j90p5_probe.ts` equal to
what Node v26.13.0 printed (canonical-index keys, `'01'` / `'-1'` / `'4294967295'` / `'٣'`, an own
`__proto__`, a Map's number key colliding with its string, a Map from an object's entries, `-0`,
`2^53` and past it, NaN, `1e21`, `undefined`, the `avgdl` float key), and 20,000 seeded Python
values through `_lifted` equal to the value-by-value algorithm it shortcuts, with the fast path
TAKEN for rows, docs and a Map of lists; 20,000 strings (Thai, astral, every lone-surrogate kind)
through `hash_hex`, `Hash.update`, `_os_text` and `_node_path` equal to the per-character path.
Mutations, each red: the digit-key test dropped, the `_keys is None` test dropped, the safe-int
test dropped, the str-key test of the Map dropped, the list items unchecked, `_hash_bytes`
encoding with surrogatepass, `_os_text` without its strict-codec test. Two are equivalent on
every reachable input and stay green: the dict's str-key test (a dict reaching `_lifted` has
string keys) and `type(...) is _JsMap` widened to `isinstance` (`_JsReadMap` iterates as its base).

**Where each guard is gated (J90-RF F3).** The mutations above were red in `cargo test`
(`tests/j90p5.rs`) only; the conformance suites stayed green under the two below, so they were
checked against what bantamkit can reach:
- *The safe-int test* (`_js_lift_ints_safe` answering True): **not equivalent; now a case.** An
  index file read back holds a JSON integer past 2^53 only by a hand edit, and `_js_json_parse`
  reads it as `JSON.parse` does, as the Python int 2^53, which is not a safe integer. A patch then
  writes the doc back through `dumpJsValue`: `9007199254740992.0` on Node and on the real guard,
  `9007199254740992` under the mutant. `--suite storage-index`, `J90-RF a head doc holding an
  integer past 2^53 is written back as fromJs lifts it (a float)` and its python literal, both red
  under the mutant (2 of 277), green on the guard.
- *The digit-key test* (`any(map(str.isdigit, keys))` dropped): **equivalent on every reachable
  input, so gated by `cargo test` alone.** It exists because a dict whose `_js_own_keys` order is
  not its insertion order must not be handed to `json.dumps` as it is. The only `dumpJsValue` call
  in the compiled sources (`hotindex.ts`, `dumps`) passes `sortKeys: true`, so `json.dumps` sorts
  the keys and both paths write the same bytes, whatever order the dict holds. A digit key does
  reach it (a `df` term such as `2026`), and the bytes are the same. It becomes reachable, and needs
  a conformance case, the day a compiled caller passes `dumpJsValue` without `sortKeys`.

**Measured and NOT taken: a per-row guarded copy of `for (const [a, b, , d] of rows)`.** On the
cold query's row loop (3,324 rows, `micro_loop.py`): the general loop 727 us; a per-row guard
proving `a`, `b` str and `d` a number with the body otherwise as lowered 761 us (facts alone move
nothing: the body's cost is the Map reads and `+` on a Map value, which no row guard proves);
the guard plus `Map.get` / `set` / `??` inline 610 us; everything inline with a runtime-checked
int `+` 314-374 us; the hand-written loop, which checks nothing, 173 us; the body alone with no
check at all 167 us. The check itself (about 45-65 ns a row, a separate pass or fused) is the
floor, and a per-row fallback that stores an unproven sum into the same Map rules out a Map value
fact. Not worth a compiler rule for at most 13% of one query.

## J90-P6 rules (#316 G4: guarded inline expansion of hot helpers)

**Where.** `Lowerer::hot` rewrites a lowered expression inside a loop body of a function (a
`for`, `for-of`, `while` or `do` body, `breaks` holding a loop), never in a comprehension element
(an inline `.map` / `.filter` / `.every` / `.some` callback) and never at module level. Three
helpers, each written as a conditional expression whose fast arm is the helper's OWN first branch
under a guard at least as strict, and whose slow arm is the unchanged call:

| Call | Expansion |
|---|---|
| `_js_m_get(m, k)` | `(m._entries.get(k, _JS_UNDEFINED) if type(m) is _JsMap and type(k) is str else _js_m_get(m, k))` (the key test dropped for a string literal) |
| `_js_strict_eq(a, b)` / `not _js_strict_eq(a, b)` | `(a == b if type(a) is type(b) is str else _js_strict_eq(a, b))` / `!=` and `not` |
| `_js_add(a, b)` | `(a + b if type(a) is int and type(b) is int and -2**52 <= b <= 2**52 and -2**52 <= a <= 2**52 else _js_add(a, b))` (the type and range test of `b` dropped for an int literal under 16 digits) |

`_js_add`'s own first branch takes two ints within ±2^53 and rounds their sum with `_js_num`; the
expansion takes addends within ±2^52 only, so their exact sum is within ±2^53 and `_js_num` would
return it unchanged. No `_js_num` is written.

**Literals.** The first operand is never a literal, and a literal second operand must be of the
fast arm's own type (a string key for `Map.get`, an int under 16 digits for `+`; never for `===`,
where a string literal is already `==` and any other could not take the fast arm), so no guard
tests a literal's type. Every generated module's header adds `UP034` to its `ruff: noqa` line: the
expansion is parenthesized also where it is a call's sole argument.

**Evaluation order.** Every operand but the first must be a name or a literal (`simple_operand`):
read again in the slow arm with no code run in between, it gives the same value. The first, when it
is anything else, is bound by `:=` to a fresh `_js_h<N>` (`type(_js_h1 := ...)`) in the guard's FIRST test, which always
runs, so it is evaluated once and before the others, as in the call. Where `:=` cannot stand
(a comprehension's iterable is lowered with `no_walrus` set; a lambda body has `in_callback`), the
first operand must be simple too, or the call is left as it is. A call whose text is not exactly
`helper(arg, arg)` (a keyword or starred argument, an unbalanced text) is left as it is.

**Not taken, measured** (docs/porting.md, *Guarded inline expansion*): `_js_get`, `_js_num`,
`_js_coalesce_value`, `_js_list_at` and comprehension elements. With all seven helpers and
comprehensions the wheel grew 12.4 KB (cap +4.8 KB) and no path moved more than the three-helper
form by more than its spread.

Pinned in `tests/j90p6.rs`: `probe()` and `fuzz(3000)` of `tests/fixtures/j90p6_probe.ts` equal to
what Node v26.13.0 printed (every pair of a 31-value pool through `===`, `!==` and `+`, a Map read
by every pool value including `true`, `NaN`, `-0`, `2^53`, `'__proto__'`, a running Map sum
through ints past 2^52); every expansion called from Python with values JS code cannot build (ints
past 2^53, bools, BigInts, `-0.0`, NaN, a lone surrogate, a `_JsMap` subclass, an object with
`_entries` that is not a Map, a dict, `None`) equal to the helper, value and type or the same
exception; the fast arms TAKEN with the helpers patched to raise; a comprehension iterable in a
loop compiles. Mutations, each red (a scratch copy of `tools/ts2py`): the addend bound 2^52 ->
2^53; the second addend's type test dropped; the first addend's bound dropped; the `===` fast arm
for any same type; `Map.get` without the key type test; `Map.get` on any receiver with
`_entries`; the comprehension iterable's `no_walrus` dropped (SyntaxError).

## J90-P7 rules: generated Python that mypyc compiles as it stands (#316 G4)

The runtime and every generated module compile with mypyc (mypy 2.4.1) with no step between ts2py
and `mypyc`: no file is rewritten, moved or annotated by hand. The adapter module is never
compiled. Interpreted, each form below is the code ts2py wrote before (`tests/j90p7.rs` holds the
probe to Node's answer both ways); compiled, each one is what keeps the answer the same.

- **Classes are non-native.** Every class ts2py writes is `@_mypyc_attr(native_class=False)`: its
  base (`_JsObject`, an Error class) is a Python class with a `__dict__` that `_js_object_get` reads
  and a `__setattr__` that `Object.freeze` relies on. `_js_name`, `_js_own` and `_js_own_methods`
  are `_ClassVar`; a getter is `-> object` (mypyc compiles no property without one). In the runtime,
  `_JsObject`, the Error classes and `_JsMatchArray` (a `list` subclass) are non-native, `_JsMap`
  allows interpreted subclasses (`_JsReadMap`), the rest are native. `_mypyc_attr` is
  `mypy_extensions.mypyc_attr` where that is installed and an identity stand-in where not.
- **A method holding a closure is a module function.** mypyc 2.4.1 cannot compile a method of a
  non-native class whose body holds a `def` or `lambda` that captures a variable (an internal
  error, mypyc/mypyc#1205, fixed by python/mypy#22237 after the 2.4.1 release). Such a method is
  written as `_js_method_<Class>_<name>(self, ...)` after the class, with the method's parameters
  and body, and the method forwards to it (`lower.rs`, `hoist_closure_methods`). ts2py emits no
  `super()`, and refuses source names starting with `_js_`.
- **J93-PF (#316 G5): a lambda made in a generator expression binds the generator's variables it
  reads, as defaults.** mypyc 2.4.1 compiles `any(_js_truthy(_js_and(done(u), lambda: reviewed(u)))
  for u in units)` (an inline `some((u) => done(u) && reviewed(u))`) to raise `UnboundLocalError:
  local variable "u"`; pure Python is correct. Measured in scratch: every builtin that takes a
  generator miscompiles it the same way (`any`, `all`, `sum`, `min`, `max`, `next`, `tuple`, `set`,
  `dict`, `sorted`, `"".join`, a generator nested in a list comprehension, a walrus element); a
  list, set or dict comprehension, `list(<generator>)`, a generator bound to a name first and a `for`
  statement compile correctly. ts2py writes a generator expression only for an inline `every` /
  `some`, and the lambdas that can stand in its element are the `&&` / `||` / `??` thunks, so the
  thunk is `lambda u=u: reviewed(u)` (`lower.rs`, `open_lambda`; a callback or sort-key lambda would
  take the default after its `*_`, keyword-only). Equal to JS: every lambda ts2py writes is called
  before its element is done (`lib.rs`, the `B023` note), so the value bound when it is made is the
  value the closure reads, and its call is unchanged (a thunk takes no argument). Not taken: a
  conditional in place of the helper (`(reviewed(u) if _js_truthy(_t := done(u)) else _t)`), which
  needs a walrus temporary in a generator (it binds in the enclosing function, and a nested `def`
  would need it `nonlocal`) and covers thunks alone. The list-comprehension thunks are left unbound
  (`[u for u in units if _js_and(done(u), lambda: reviewed(u))]` compiled correctly), so the change
  moved one generated line (`_generated/shiftworkcore.py`, `conclusion_refusal`). `tests/j93pf.rs`
  holds each shape with a log of which right sides ran, to Node's answer pure and, with
  `TS2PY_MYPYC`, compiled (unbound: `UnboundLocalError`).
- **`instanceof` is `_js_instanceof(x, C)`.** Compiled, `isinstance(x, C)` of a non-native class C
  tests the exact type (mypyc takes C for a native class and counts no subclass), so an interpreted
  subclass (`_Core(MemoryStore)`, `_Opaque(PyScalar)`, every adapter class under `_JsObject`) was
  not an instance. The helper's `isinstance` is the builtin. The runtime's own checks of its
  non-native classes read `type` variables (`_JS_OBJECT_CLASS`, ...) for the same reason. The
  helper is `-> bool`: compiled, an unannotated function returning the builtin's answer gives the
  int 1 or 0 (mypy 2.4.1), which `JSON.stringify` writes as `1`; `tests/j90p7.rs` was red on it.
- **A module-level variable is `_JsAny`** (a ts2py `_JS_` constant, a hoisted regex, is `_Final`).
  mypy types an unannotated one by its first value and mypyc then refuses any other type, which JS
  allows: a shim forwarding `GATE_FLOOR = 1.5` over `1`, or a module `let` that goes from `3` to
  `1.5`. A typed body's second name (`_f__typed = f`) is left as it is.
- **A name a shim rebinds is read at call time** (`lib.rs`, `REBOUND`, one row per name with its
  reason). mypyc binds a module's own functions and the functions and classes it imports; a row's
  function is decorated `@_js_late` (the identity; mypyc calls a decorated function through the
  module's globals) and a row's import is bound to an `_JsAny` variable of the same name.
- **The runtime's constants are `_Final`**, and no lone surrogate is spelled as a literal (mypyc
  writes literals as UTF-8): `_JS_LEAD_MIN` and its three siblings are `chr()` values.
- **The adapters declare `BantamError` to a type checker** (`if _typing.TYPE_CHECKING:`): it is
  built by the module's `__getattr__`, a base mypy cannot see is `Any`, and mypyc builds a class on
  an `Any` base on `object` alone, silently (a compiled `MemoryValidationError` refused its message).
- `fromJs` (`_lifted`) moved from the adapters to the runtime as `_js_lifted`, unchanged, so a
  compiled build compiles it.

Not taken, measured (docs/porting.md, *mypyc*): compiling the adapter module (it needs a concrete
`BantamError`, a `cmp_codepoint` without a function attribute and a native `_JsReadMap`; built that
way it segfaulted on the first index build); native generated classes (they would need
`_js_object_get` and `Object.freeze` rewritten off `__dict__` and `__setattr__`).

## J90-P7B rules: three shortcuts beside the generated modules, each equal to what it shortcuts (#316 G4)

No lowering changed. Three pieces of the Python ts2py writes beside the generated modules answer
faster, each pinned equal to the code it shortcuts in `tests/j90p7b.rs`:

- **`pyRoundFloat9` is the runtime's `_js_py_round_float9`** (the adapters' `py_round_float9` is
  that function), so a compiled build compiles it, and it carries `pysem.ts`'s own J68-5 fast path:
  a float `0 < x` with `y = x * 1e9 < 2**40` whose fraction is more than 1e-3 from one half is the
  nearer whole over 1e9. Every other value is CPython's `round(x, 9)`. Pinned equal (value, sign,
  type) over 400,000 seeded values, near-ties included; a mutant without the 1e-3 band differs on
  19,314 of 40,000 exact ties.
- **`path.basename` / `path.dirname` on POSIX** answer a path that does not end in `/` from its last
  `/` (`rfind`, in C): `basename` everything after it, `dirname` everything before it when it is
  past the second unit. Any other path takes the statement-for-statement port. Pinned equal to the
  port over every path of up to seven units drawn from `a`, `/`, `.`, `é`.
- **`pyReadText`** opens a path `_pure_as_is` accepts (POSIX, non-empty, no doubled `/`, no `.`
  part, no trailing `/`: a sufficient test of `str(PurePath(p)) == p`) with `io.open`, as
  `Path.read_text` itself does, without building the `Path`. Pinned: `_pure_as_is` never accepts a
  path `PurePath` rewrites, and the answer (text, or exception type and message) equals
  `Path(p).read_text(encoding='utf-8')` for a file, a CRLF file, a non-UTF-8 file, a directory and
  a missing path, each spelled five ways.

`fs.statSync` / `fs.lstatSync` check their one option without building a set, and `BigIntStats`
stores its five fields one by one: the same dict, in the same order.


## J90-PF rules: the pure build's speed, without a changed answer (#316 G4)

Every rule below writes, where it fires, the helper's own first branch under a guard at least as
strict as the helper's test for it, and the unchanged helper call otherwise; or a runtime fast path
that answers exactly what the general path answers for the inputs it admits. Pinned in
`tools/ts2py-bantamkit/tests/j90pf.rs` (below); measured in docs/porting.md (*after J90-PF*).

**Expressions in a loop body (`hot`, as J90-P6).**

| Call | Expansion |
|---|---|
| `_js_m_get(m, k)` | the J90-P6 form, its key test widened: `(type(k) is str or type(k) is int and -9007199254740992 <= k <= 9007199254740992)` (a safe int is its own `_js_key` too); no key test for a string literal or an index literal (a non-negative int under 16 digits) |
| `_js_m_has(m, k)` | `(k in m._entries if type(m) is _JsMap and <key test> else k in m._items if type(m) is _JsSet and <key test> else _js_m_has(m, k))` |
| `_js_strict_eq(a, b)` / `not ...` | the J90-P6 form, and two safe ints (`_js_strict_eq`'s second branch): `... if type(a) is type(b) is str or type(a) is type(b) is int and -2^53 <= a <= 2^53 and -2^53 <= b <= 2^53 else ...` |
| `_js_list_at(xs, i)` (a proven list) | `(xs[i] if type(i) is int and 0 <= i < len(xs) else _js_list_at(xs, i))`; both names (the guard tests no receiver) |
| `_js_m_push(xs, x)` as a value | `(xs.append(x) or len(xs) if type(xs) is list else _js_m_push(xs, x))`; `xs` a name and `x` a name or a literal, so `len(xs)` reads the list the item went to |

**Statements in a loop body (`hot_stmt`).** Each is an `if`/`else` whose `else` is the call as
written; the result is discarded, as the statement discards the call's.

| Statement | First arm, under its guard |
|---|---|
| `m.set(k, v)` | `m._entries[k] = v` if `type(m) is _JsMap`, the key test above and `m._keys is None` (`_js_m_set`'s own first branch); `m` a name, `k` a name or a literal, `v` a name, a literal or a list display of them (`[row]`), so nothing runs between the guard and the store |
| `xs.push(x)` | `xs.append(x)` if `type(xs) is list`; `xs` a name, `x` anything: `xs.append` reads the list before `x` is evaluated, as JS reads the receiver first |
| `xs[i] = v` | `xs[i] = v` if `type(xs) is list and type(i) is int and 0 <= i < len(xs)` (`_js_put`'s first branch); `xs` and `i` names (or `i` an index literal), `v` a name or a literal |

**Reads by a number (member lowering).** In a loop body, `o[k]` with `o` a name and `k` a name the
compiler proved a number, or an index literal: `(o[k] if type(o) is list and type(k) is int and 0 <=
k < len(o) else _js_get(o, k))`, `_js_get`'s own branch for a list and an int. A key not proven a
number is left to `_js_get` (a dict read would pay a list test for nothing).

**Anywhere.**

- `[...new Set(xs)].sort(cmp)`, `cmp` an adapter whose row promises `compare-codepoints` (not a
  local) and `Set` the builtin, with the receiver lowered as exactly `[*_JsSet(<xs>)]`:
  `_js_sort_unique(xs, cmp)`, which answers `sorted(set(xs))` for a list of `str`s (and
  `cmp._js_codepoint_order`, as `_js_m_sort` checks it) and the general lowering otherwise.
- `xs.sort((a, b) => a - b)` (or `b - a`), the key the first parameter itself:
  `_js_sort_num(xs, descending, compare)`: a list of two or more safe ints sorts by value (ties are
  equal ints, so every stable order is the same), anything else is `_js_sort_keyed` as before.
- `s.endsWith(lit)` / `s.startsWith(lit)`, `lit` an ASCII string literal: `s.endswith(lit)` for a
  proven `str`, else `(s.endswith(lit) if type(s) is str else _js_m_endsWith(s, lit))` with `s` a
  name. An ASCII unit is its own code point and no surrogate unit equals one, so comparing code
  points is comparing code units; a literal that is not ASCII (`'\ude00'`) keeps the helper.
- `xs.push(a, b, ...)` as a statement on a proven list: `xs.extend((a, b, ...,))`, the helper's own
  `extend`, the receiver read first.

**Runtime fast paths.** `_js_str` of a safe int is `str(v)`; `_js_m_get` / `_js_m_set` /
`_js_m_has` take a safe-int key as its own tag; `_js_rows(m, 2, ...)` of a plain Map with no kept
keys walks `_JsMap.__iter__`'s own snapshot and yields each pair as a tuple (always unpacked at
once); `_js_json_stringify` of a list of strings, booleans, nulls, safe ints and lists of them (64
levels, no list twice in a level) is `json.dumps(ensure_ascii=False, separators=(",", ":"))` when
the text holds no lone surrogate (strict UTF-8 encodes it); `_js_json_ints_exact` counts a `-0`
only after `[`, `,`, `:` or the start (past blanks), as it already counted a 16-digit run; and
`_js_json_parse` takes that scan for a text of 513-2048 characters with a comma every eight or fewer
(an index shard) as well as past 2048. Which decoder parses is a cost: both read every text the
scan admits to one value.

**Adapters** (`ts2py.toml`): `statStamp`, `statMtimeNs` and `statFile`
(`runtime-ts/src/storage/statstamp.ts`) answer the hot index's three stat reads from `os.stat`
without a `BigIntStats` object; `parseNative` also returns `front`, the text it split.

Pinned in `tests/j90pf.rs`: `probe()` and `fuzz(3000)` of `tests/fixtures/j90pf_probe.ts` equal to
what Node v26.13.0 printed (a pool of 30 values through `===` / `!==`, a Map and a Set by every pool
value with `-0`, NaN, `true`, 2^53 and 2^53 + 1 from JSON, a Map keyed by ints, `push` as a value,
as a statement and of several items, stores at and past the end, reads by a counted and a literal
index of a list, a string with an astral character and an object, `[...new Set(xs)]` with duplicates
and a lone surrogate, `a - b` sorts with a tie, `-0`, big ints and NaN, `endsWith` / `startsWith`
with astral and lone surrogates and a non-ASCII needle, `JSON.stringify` with every escape, a lone
surrogate, shared lists and big ints, `JSON.parse` with `-0` in slugs, as tokens, in an exponent,
and long texts); every expansion called from Python with values JS cannot build and held to the
helper (value and type, or the same exception); the fast arms TAKEN with the helpers patched to
raise; each runtime fast path against its general path over seeded inputs (4,000 sorts each way,
2,000 Map walks deleting mid-walk, 3,000 Map and Set reads and writes, 6,000 stringified values,
6,000 JSON texts); the stat adapters against `BigIntStats` over a file, a directory, a symlink, a
dangling symlink and missing paths; `front` against the split text (CRLF, a nested `---`).

Mutations, each red in `cargo test --test j90pf` (a scratch copy of both crates and
`runtime-py/src`, one at a time): `_js_sort_num` without the safe range; `_js_sort_unique` without
its `str`-only test; `_js_json_plain` without the int range, and with a list twice in a level
allowed; `_js_json_stringify` without the lone-surrogate check; `_js_json_ints_exact` treating no
`-0` as a token; `_js_rows`' Map path taken with kept keys; `_js_m_get` and `_js_str` with an
unbounded int; the `get` / `has` key test with an unbounded int; the `===` int arm unbounded; the
store without `0 <=`; the push value without its length; the member read on any receiver; `endsWith`
of any literal (red once the probe's receiver was a name, which the rule requires); the statement
`set` with kept keys allowed; the `has` Set arm on any receiver with `_items`; `statFile` through
`lstat`; `statStamp` with `st_dev` for `st_ino`; `parseNative`'s `front` split from the text read
without universal newlines.

## J91-1 rules: type facts a guarded expansion reads (#341)

Three new facts (`src/types.rs`, `Fact`), each a property of the Python value, met like the others
over every assignment and return (SUBSET.md, *Types*), and one rule that reads them: a guarded
expansion (J90-P6 / J90-PF, `hot` / `hot_stmt` and the loop-body member read) leaves out each test
an operand's fact already answers, and is its fast arm alone when none is left.

| Fact | The value | Proved by | Why it holds |
|---|---|---|---|
| `map` | `type(v) is _JsMap` | `new Map(...)` of the builtin (not a compiled class, not a local named `Map`), and `new Map(Object.entries(x))` (`_js_map_entries`) | both construct a `_JsMap` itself or raise; a binding keeps the flag (it is the value's type, which no later mutation of the Map changes) |
| `int` | `type(v) is int`, `-2**53 <= v <= 2**53` | a whole literal Python spells as an int (`py_number`: below 2**53, not `-0`) and its negation; `+` / `-` of two indices; a counted update | a literal is that int; the sums are below |
| `idx` | `type(v) is int`, `0 <= v <= 2**52` (`IDX_MAX`) | a whole literal in `[0, 2**52]`; `.length` of a proven list or `str` (`len_idx`); a proven list's `push` as a value; a counted loop's variable in its body | lengths: a list past 2**52 items needs 32 PiB of item pointers and a `str` past 2**52 UTF-16 units 2 PiB in one object, where the largest single-image machines address under 2**47 bytes; the loop: below |

**Counted loops** (`lower.rs`, `counter`). `for (let i = L; i < B; i += S)` (also `i = i + S`,
`i++`, `++i`) with `L` a whole literal in `[0, 2**52]`, `S` a whole literal in `[1, 2**20]`, `B` a
whole literal in `[0, 2**52]`, a name proven an index, or `.length` of a name proven a list or a
`str` (`idx_bound`), and the update the ONLY assignment to `i` inside the statement
(`Assume::assign_spans`: the span start of every assignment target, per binding; the `let` is
visible only inside the `for`, so an assignment anywhere else is to another binding). In the body
`i` is narrowed to an index: it starts at `L >= 0`, only the update moves it, upward, by a whole
`S`, so it is an int `>= 0`; the body runs only where `i < B` just held and `B <= 2**52`. The
update is written `i = i + S`, Python's int `+`: at most `2**52 - 1 + 2**20 < 2**53`, so it is the
double sum JS computes, and the binding observes a safe int (`int`, not `idx`: past the body `i`
may be `B - 1 + S`).

**Arithmetic.** `a + b` and `a - b` of two indices: `a + b` / `a - b` with no `_js_num` (the exact
result lies within `[-2**52, 2**53]`, a double's exact int), an `int`.

**Guarded expansions** read the fact of each operand from the read of that name made while lowering
the expression the expansion rewrites (`Lowerer::proven`; `name_facts` stamped by `fact_seq`, so a
fact from an earlier read never applies; an optimistic fact never does), and drop:

| Expansion | Test dropped | When |
|---|---|---|
| `m.get(k)` / `m.has(k)` | `type(m) is _JsMap` (and `has`'s Set arm) | `m` proven a Map |
| `m.get(k)` / `m.has(k)` / `m.set(k, v)` | the key test | `k` proven a `str` or a safe int: each is its own `_js_key` |
| `m.set(k, v)` | `type(m) is _JsMap` | `m` proven a Map (`m._keys is None` stays: it is a property of the contents) |
| `===` / `!==` | the `str` arm; a side's int and range tests | one side proven a number (so never two `str`s); a side proven a safe int |
| `a + b` | `b`'s int and range test; `a`'s | `b` proven an index (within half the safe range); `a` proven one (a name) |
| `xs[i]` (`_js_list_at`, the loop-body read) | `type(i) is int`; and `0 <=` | `i` proven a safe int; an index |
| `xs[i] = v` | `type(xs) is list`; `type(i) is int`; `0 <=` | `xs` proven a list; `i` a safe int; an index |
| `xs.push(x)` as a value | `type(xs) is list` | `xs` proven a list |

**Measured and not taken** (docs/porting.md, *The pure build after J91-1*): element facts of a
container a function fills itself (`tfs`'s rows, `rows`' Maps) and of what a function returns
(`tokenizeV2`'s `str`s), whose bound in `derive` is under 1.3 ms of a 14-source build; a
`shardHash` without `shardOf`'s memo for `derive`, which moved nothing; and bounding `derive`'s
per-field loop by `flens.length` (so `fi` is counted), reverted: Node's `cold query x20` measured
0.5 ms slower after it, three runs (n = 9, 11, 15).

Pinned in `tools/ts2py-bantamkit/tests/j91.rs`: `probe()` and `fuzz(3000)` of
`tests/fixtures/j91_probe.ts` equal to what Node v26.13.0 printed (`fixtures/j91_probe.node.txt`):
a `new Map()` set, read and tested by every pool value (from JSON: lone surrogates, `1` and `1.0`,
`-0`, ints past 2**53, `true`, `null`) and by counted indices, NaN / `-0` / `0.5` keys proven
numbers, a `new Set()`, a Map passed in; counted loops reading at `i`, `i + 1` past the end and
`i - 1` (-1 first), storing at `i + 1`, a stride and a literal bound; loops that are not counted
(the body assigns `i`, a negative start, a bound or a start passed in, a stride that is a name),
`.length` of an object, a store by a counted index into an object; `+` / `-` of indices, of a safe
int past 2**52 (`big + 2` rounds), `===` against JSON ints past 2**53. Every fast form has a guarded
twin (operands through `opaque`, counters by `while`): the fuzz counts the cases where they differ
(0, in Node and in Python), and in Python both twins run over 3,000 seeded lists of values JS cannot
build (ints past 2**53, bools, `1.0`, `-0.0`, NaN, `inf`, BigInts, `None`) with the same answer or
exception, and a Map parameter that is a subclass, a dict, a Set or `None` answers as the helpers.
The compiled text is asserted to hold each form where its fact holds and the guard where it does not.

Mutations, each red in `cargo test --test j91` (a scratch copy of both crates, one at a time,
`/private/tmp/claude-501/j91/mut/run.py`): a counted loop with another assignment to `i` inside it;
any start; any name as the bound; any stride; `.length` of any receiver an index; `new Set()` a
Map; `===`'s unproven side without its range test; two safe ints (not indices) added plainly; an
addend proven a safe int (not an index) untested; a list read by a safe int without `0 <=`; a key
proven any number taken as its own tag; a store into any receiver as into a list.

## J91-2 rules: two exact runtime helpers, and the type tests mypyc narrows by (#341)

Measured in docs/porting.md (*The pure build after J91-2*). Pinned in
`tools/ts2py-bantamkit/tests/j92.rs` (the two helpers) and `tests/j91.rs` (the type tests).

**`hash_hex_int` (the shard hash).** `parseInt(createHash(A).update(x, 'utf8').digest('hex')
.slice(0, N), 16)`, the hash chain J90-P2 matches (`A` a literal `'sha256'` or `'sha1'`, the
`node:crypto` adapter not shadowed), `N` a whole literal in `[1, 13]`, the slice's start the literal
`0` and the radix the literal `16` (`hash_int_chain`): `hash_hex_int(A, x, N)`, an index. A sha1
digest is 40 hex digits and a sha256 one 64, so the slice is N lower-case hex digits and `parseInt`
reads all of them: the int they spell, below 16**13 = 2**52. The adapter hashes `hash_hex`'s bytes
(`_hash_bytes`, the same lone-surrogate and surrogate-escape handling) and reads the first N digits
(`int.from_bytes` of the first N/2 digest bytes for an even N: the same digits, big-endian); any
value but a `str` is `int(hash_hex(A, x)[:N], 16)`, so it is `hash_hex`'s answer or its refusal.
`x` is evaluated before the call and nothing before the hash can throw, as in JS. Not taken: 14
digits or more, a slice from anything but 0, another radix or none, a slice of anything but the
chain.

**A destructuring for-of over a proven list.** `for (const [a, b, ...] of xs)`, `xs` proven a list
and its elements not proven fresh tuples of the pattern's length (J87 unpacks those directly):
`for _js_rN in xs:` and, first in the body, `a, b, ... = _js_rN if type(_js_rN) is list and
len(_js_rN) == n else _js_row(_js_rN, n, wanted)`. `_js_rows(xs, n, wanted)` over a list is `for
item in xs:` yielding `item` when it is a list of exactly `n`, `item[:n]` when longer, and
`_js_get` of each wanted index otherwise; `_js_row` is that answer for one item. Python's list
iterator is the one `_js_rows` iterated, so an item pushed during the walk is visited (as in JS),
and the unpack runs at the start of each pass, where the generator's resume ran. No generator is
made or resumed (`encodeSegments`, 8,285 calls of 2.65 rows: 5.25 to 4.42 ms, 3.14).

**A fact drops a range or sign test, never a type test.** J91-1's facts also left out `type(m) is
_JsMap`, `type(xs) is list` and `type(i) is int`. Those are the tests mypyc narrows a value by: under
`type(m) is _JsMap` it reads `m._entries` from the native struct, without it `CPyObject_GetAttr`
(checked in the C mypy 2.4.1's mypyc writes for a two-function module: `((M *)m)->__entries` with
the test, `CPyObject_GetAttr(m, '_entries')` without). Every generated function is unannotated, so
mypy does not check its body and a value's only static type is what such a test narrows it to; a
local annotation is refused there (`annotation-unchecked`) unless the build's mypy configuration
changes, which J90-P7 fixed. So J91-2 keeps every type test and drops only what a fact answers
beyond it:

| Expansion | J91-1 | J91-2 |
|---|---|---|
| `m.get(k)` / `m.has(k)` / `m.set(k, v)`, `m` a proven Map | no receiver test | `type(m) is _JsMap` (`has` still has no Set arm) |
| `xs[i]` / `xs[i] = v`, `i` an index | `i < len(xs)` | `type(i) is int and i < len(xs)` |
| the same, `i` a safe int (not an index) | `0 <= i < len(xs)` | `type(i) is int and 0 <= i < len(xs)` (as unproven) |
| `xs[i] = v` / `xs.push(x)` as a value, `xs` a proven list | no list test | `type(xs) is list` |
| `===` / `!==`, a side a proven safe int | no test on that side | `type(x) is int` |
| `a + b`, `a` or `b` an index | no test on it | `type(x) is int` |

A type test the fact proves always passes, so each fast arm runs where it ran; where it would not
pass the helper answers, as everywhere. Pure cost: about 0.5 ms of `derive` (3.14); compiled, the
cold build and compaction come back to main's (porting.md).

**Measured and not taken** (3.14, `derive` of the 14-source build inside the real refresh, best of
4 per process, 6 interleaved processes per variant, hand-edited generated code;
`/private/tmp/claude-501/j92/{mkexp.py,vdrive.py}`): a `Counter`-backed tally of `toks` into `tfs`
(79.7 ms against 79.0 as generated and 77.5 for the same loop with no guards at all: 25k of 27k
tokens are distinct, so `_count_elements` saves a dispatch per repeat and a second pass pays it per
distinct term); a group-into helper (`_js_group_push(table, key, value)`, the get-or-set-and-push
as one call: 79.5, the call costing what its tests save; the unguarded inline form is 78.0, which
needs element facts of `words`' Maps); `shardOf`'s memo read and written inline (78.1 against 78.6:
three helper calls per term, not worth a module-`let` Map fact); a one-time element check per
`encodeSegments` call (7.89 ms against 5.25 for 8,285 calls: the check costs more than the guards on
2.65 rows); a `sum`-based int scan in `_js_lift_values_same` (0.07 ms against 0.29 for the type scan
of 47,161 items, but `sum` admits an `int` subclass the type scan refuses).

Pinned in `tests/j92.rs`: `probe()` and `fuzz(3000)` of `tests/fixtures/j92_probe.ts` equal to what
Node v26.13.0 printed (`fixtures/j92_probe.node.txt`, 51 lines): every N in [1, 13] of both
algorithms over strings with lone lead and trail surrogates, a split pair, astral characters, U+FFFD,
NUL and 300 characters, the chains not taken (14 digits, a slice from 1, radix 10, no radix, a slice
of the input), rows shorter and longer than the pattern, empty, with holes, one name and a list
pushed to while walked, each against a twin laundered through `opaque`; the compiled text holds
each form where it applies and not where it does not. In Python: `hash_hex_int` against the general
lowering (`_js_parse_int(_js_str_slice(hash_hex(...), 0, N), 16)`) over 3,000 seeded strings of
lone, escaped and paired surrogates for every N and both algorithms, and over `None`, numbers,
bools, `bytes`, `bytearray`, `memoryview`, a list, a dict, undefined, a BigInt, a Map and `str`
subclasses (the same answer or exception); `_js_row` against `_js_rows` for each of 15 items JS
cannot build (tuples, strings, dicts, a Map, `None`, `7`) and four patterns; the inline unpack
against `_js_rows` over 3,000 seeded lists of them (81,144 checks, 0 differ).

Mutations, each red in `cargo test --test j92 --test j91` (a scratch copy of both crates, one at a
time, `/private/tmp/claude-501/j92/mut/run.py`, 13 of 13 red): 14 digits taken; any slice start;
any radix; the adapter reading bytes for an odd count; the adapter hashing a `str` subclass or
`bytes` as a `str`; any iterable unpacked in the loop; a list at least the pattern's length unpacked
as it is; `_js_row` not slicing a longer list; a proven Map's receiver test dropped; an index store
without its type test; `===` without a proven int's type test; `+` without an index's type test; a
list read by an index without its type test.

J91-1's mutations after this change: the nine whose code is still there (any assignment inside a
counted loop, any start, any name as the bound, `.length` of any receiver, `new Set()` a Map,
`===`'s unproven side without its range test, two safe ints added plainly, any proven number a key's
own tag, any stride) are still red in `cargo test --test j91`; the three that mutated a test J91-2
now always writes (an addend's, a list read's and a store's type tests) have no code left to mutate.

## J91-3 rules: element and return facts (#341)

Measured in docs/porting.md (*The pure build after J91-3*). Pinned in
`tools/ts2py-bantamkit/tests/j93.rs` (fixtures `j93_probe.ts` and `j93_lib.ts`, two modules in an
import cycle).

**`own` and `elem`.** A new flag of `types::Fact`, `own`: the value is a list, `_JsMap` or `_JsSet`
nothing else can reach. A value is `own` when it was just made (an array literal, `new Map()`,
`new Set(...)` of the builtins, `s.match(re)` of a `g` regex), when it is the read of a sealed
binding (below), or when it is what a function returns and every return of it is `own`. `elem`
(J87: what every element of a frozen constant is) now also says what an `own` value holds: a list's
elements, a Set's items, a Map's entries (as the fresh `[key, value]` pair its for-of yields, so
`tuple` holds the key's and the value's facts). A binding keeps `own` and `elem` only when sealed;
every other binding keeps the flags alone (`shallow`), as before. A module constant is never `own`.

**Sealed bindings** (`lower.rs`, `Seal`, `seal_read`, `fill`, `sealed_fact`). A local `const` bound
to an `own` value is sealed when every read of it is one of:

| Read | Why it lets nothing else reach the value |
|---|---|
| receiver of `push` / `set` / `get` / `has` / `add` | the builtin reads or changes it in place; what `push` / `set` / `add` puts in is met into the binding's `elem` (`fill`) |
| object of `.length` / `.size`; a for-of's iterable | a read in place |
| `return x` in the body that declares `x` (`Seal::Return`), when every nested function that reads `x` is a sealed closure (`returnable`) | the caller gets the only reference: the frame is gone and no function that reads `x` can still run |

A sealed closure is a `const f = (...) => ...` whose every read is a direct call from the body
that declares it (`Seal::Call`): it cannot run once that body has returned. Any other read of the
binding (an argument, an alias, an index read or store, `splice`, a return from a nested function)
unseals it (`Assume::unsealed`, which only grows), and the binding keeps nothing of what the value
holds. What a sealed binding keeps of an element is shallow (an element is a value other reads can
reach and change), except that a Map's entry stays a pair (each iteration makes a new one). What is
put in: `push(v...)` the meet of each `v`'s shallow fact (a spread: nothing); `set(k, v)` the pair
of `k` (less `f64`: `-0` is stored as `0`) and `v`; `add(v)` a `str` only when `v` is one (a
`str` item is itself; a number's tag may not be). An optimistic argument puts in "anything" for the
round (`Fact::top`, the meet's identity), as every optimistic value does.

**Reads of what a sealed value holds.** A for-of over it binds each element's fact (J87's rule,
now for any `elem`); a destructuring for-of over a Map binds the pair's sides and still walks it
with `_js_rows` (no pair is made); `m.get(k)` of a Map whose entries are proven is the value's
fact met with `undefined` (`contents_fact`); a Map none of whose entries was ever set answers
`undefined`.

**Return facts across modules** (`lib.rs`, `ModuleExports::rets`, `Lowerer::export_rets`). The
compile runs in rounds (`MAX_COMPILE_ROUNDS` = 4): each lowers every module, to its own settled
fixpoint, with what the previous round proved of the other modules' exported functions (nothing in
the first), until a round proves what it was given. A call of an imported function proves what
both of its bodies' returns proved, met (a call by the exported name runs the guarded entry, which
runs the untyped body for an argument it cannot admit); an untyped function's one body; nothing for
a function whose returns were never seen, a generator, or a name a `[[rebound]]` row names (the
call may not run this body). Every round's facts are sound: the first assumes nothing of another
module, and each later one only what an earlier round proved of the same JavaScript functions,
whose Python answers do not depend on how their bodies were lowered (every lowering answers what JS
answers). A round left unsettled at the cap is still sound, and is the output.

**An adapter row's `str` contract** (`adapters::Contract::Str`, `contract = "str"`): the function
answers an exact `str` or raises, whatever its arguments, so a call is a proven `str`. Taken by one
row: `pyNfkcLower`, whose adapter is now `str.lower(unicodedata.normalize('NFKC', text))`.
`normalize` refuses anything but a `str` (TypeError, as before); `str.lower` is the base method, so
a `str` subclass with its own `lower` (whose `normalize` may answer the argument itself) still
gives an exact `str`. For an exact `str` it is the same call as before.

**A `g` match** (`contents_fact`): `s.match(re)`, `re` proven a `_JsGlobalRegExp` (a new flag,
`gregex`, of a `g` literal and of a module constant bound to one), is `null` or an `own` list of
`str`s (`_js_m_match`: every match's text through `_js_from_units`). A match without `g` proves
nothing of its elements (a group may be `undefined`).

**`a ?? b`** is `a` only where `a` is neither `null` nor `undefined`: what `a` is when defined, met
with `b` (was: `a`'s fact met with `b`'s, so `x ?? []` never proved a list).

**A for-of `const` may be narrowed** by a guard (`Array.isArray(v)`), as any `const`: it is never
reassigned in the body, and each pass binds it anew. **And no narrowing outlives an assignment**:
a binding is narrowable only when nothing assigns it (`Assume::assign_spans`). A `const` and a `let`
of one name in two blocks of one function are one Python binding (one key), so the `const`'s key in
`consts` let a guard narrow the `let` past an assignment to it: `let v = rows[1]; if
(Array.isArray(v)) { v = opaque(5); v.length }` was `len(v)` (a TypeError where Node answers
`undefined`). No shipped module had that shape (the regenerated modules are unchanged by the fix).

**The JSON integer scan, over bytes** (`_js_json_ints_exact`, runtime). The same answer as J90-PF's
(pinned against that function, embedded in the test, over 60,000 seeded texts of token-like atoms;
and `JSON.parse` answering the slow decoder's value and types over 3,000 seeded arrays): the `-0`
candidates by the same pattern over the UTF-8 bytes (no byte of a multi-byte sequence is ASCII),
and the runs of 16 digits first through a probe (`_JS_JSON_RUN_PROBE`: a digit to `0`, each of `[`,
`,`, `:`, `-` and the four blanks to `a`, any other byte to `b`). A run that could be a token starts
right after one of those or at the start, so a probe with no `a` + 16 zeros that does not start
with 16 zeros has none; only a probe with such a candidate walks the runs as before. A hot index
tail's 19-digit `mtime_ns` strings (each a run after a quote) no longer cost a Python loop step each:
the scan of a full refresh's 14 tails (600 KB) 1.03 to 0.69 ms (3.14).

**Two TypeScript respellings, neither slower in Node** (porting.md): `tokenizeV2`'s one-unit run
pushes `s.slice(runAt, end)` (the one unit `s[runAt]` is, `end - runAt === 1`, but a `string`
without the `undefined` an index may answer), and `derive`'s encoded tables iterate `[key, r]`, not
`[t, r]` (Python has one `t` per function, and the token loop's `t` is proven a `str`, which those
keys are not). And `write` reads each family's prints once, not per shard.

Mutations, each red in `cargo test --test j93` (a scratch copy of both crates, one at a time,
`/private/tmp/claude-501/j91rf/mut/run20.py`, 20 of 20 red): every read a sealed use; a nested
function's reader never stopping a sealed `return`; a sealed `return` from any function; a sealed
closure called from anywhere; what `push` / `set` / `add` puts in never met; `Seal::Use` for any
method; a pushed value's contents kept (not shallow); any item `add`ed to a Set kept; `new
Set(list)` of any list's items `str`s; a Map's `get` never `undefined`; a `[[rebound]]` name's
returns taken; a function's typed body's returns alone; the `str` contract for any adapter; the
`str` adapter calling its argument's own `lower`; any regex's match a list of `str`s; `a ?? b`
proving `a`'s facts alone; a narrowing past an assignment; `-` before a run not a JSON scan
candidate; a candidate run not walked. And (J91-R F1) a `new Map(entries)` read as a Map made
empty (`elem` vacuous, so a sealed Map none of whose entries was `set` answers `undefined`):
`const mm = new Map([['a', 5]]); const r = mm.get('a') ?? []; r.length` would be `len(r)`, a
TypeError where Node answers `undefined`; pinned by `mapMade` and its `opaque` twin
`mapMadeGuarded` (both answer `o:undefined` in Node and Python, and `.length` stays `_js_len`).

## Nullish reads and extra arrow arguments (#345)

`_js_get` raises `_JsTypeError` for `null` and `undefined` receivers, retaining the JS error
message. This makes the caught value an instance of the compiled `TypeError` and `Error`
classes, with their `name` and `message` properties. Other unsupported property reads keep
their existing refusal errors.

Every lowered nested arrow accepts surplus positional arguments, including an arrow bound
to a local `const`. Python evaluates all call arguments before the function runs, preserving
the side effects of arguments that JS ignores. The rest binding uses the reserved `_js`
prefix so a source parameter named `_` cannot collide. The existing `loose` distinction for
omitted parameters is unchanged.

`tests/try_semantics.rs` compiles `fixtures/try_semantics.ts` and compares its answers directly
with Node. It covers 35 static/computed reads (nullish receivers and ordinary controls), plus
128 seeded rounds of zero-, one-, and two-parameter arrows, defaults, aliases, loose arrows,
the `_` parameter, and extra arguments with side effects. Removing either fix independently
makes its corresponding test fail. Regenerated modules differ only in these nested-arrow
signatures and the runtime's nullish-read exception class; the TypeScript sources are unchanged.

## J93-3 rules (#316 G5 a: `shiftworkcore.ts`, the pure half of shiftwork, generated)

J93-3 split `runtime-ts/src/shiftwork.ts` statement for statement: every judgement over a document
already read (the batch view and its #263/#264/#265 refusals, the run-output, conclusion and submit
refusals, the hints, `modelRefusal`, `accountingRefusal`, `reservedRefusal`, the agreements, the
follow-up unit and the follow-ups' graph and role checks, `planBatches`'s answer, the draft up to
its write, `timestamp`) moved to `shiftworkcore.ts`, which ts2py compiles in the G1-G4 call; the
I/O half stays in `shiftwork.ts` (Node's answers unchanged: npm test; J93-4 generated it too, below). Three seams are passed in as
functions, called where the reference read them: the accounting line's shape, the checkpoint
schema, the budget view. The first compile of the module counted **18 refusals**: 9 imports with no
adapter (rows below), 3 callbacks that were not inline arrows (`.map(idOf)` twice, `.map(toJs)`:
written as arrows), `resumes++` as a statement in a `for` body (`resumes += 1`), `.write` read off
`DraftArgs` (a member name a class in the call declares: read by destructuring), and one `.flatMap`.
Found by running the compiled module: `Array.prototype.indexOf` (`listed.indexOf(text)`) reached the
string-only `_js_m_indexOf` and raised at run time; it is now a list rule (G5-3). **3 new rules, 9
adapter rows.**

| # | Rule | Status | Pinned by (`tools/ts2py-bantamkit/tests/`) |
|---|---|---|---|
| G5-1 | `a.flatMap(cb)` (an array) -> `_js_m_flatMap`: `cb(item, index, a)` for each index below the length read at the start that is still present; a result that is an array (a `list`) is spread one level deep, any other appended as it is | new | `g5.rs` probe (spread, `[]`, a non-array, `[[x]]` kept one level, index and array arguments, a callback that pushes and one that pops, `null`/`undefined` results) and 50,000 seeded calls folded into a digest equal to Node's; red when every level is flattened |
| G5-2 | `new Date(ms).getUTC<Field>()` for `FullYear`, `Month`, `Date`, `Hours`, `Minutes`, `Seconds` -> `_js_date_utc(ms, "<Field>")`: TimeClip (not finite, or past 8.64e15 in magnitude, is an invalid Date whose every getter is NaN), the time truncated toward zero, then floor division into UTC days and `_js_civil`'s proleptic Gregorian date; a boolean, `null` and `undefined` through ToNumber, a string refused at run time. A `Date` held in a binding is not lowered (its getter is the adapter's, which provides none of these) | new | `g5.rs` probe (38 instants: both TimeClip ends and one past each, years 0, -1, 1, 9999, 10000, before 1970 by a millisecond, fractions, NaN, ±Infinity, -0, booleans, null, undefined, 2**60) and 50,000 seeded instants equal to Node's; red when the time is rounded instead of truncated. `shiftwork._timestamp` is the generated `timestamp` over the years 1 to 9999, where `test_timestamp_is_the_generated_one_where_gmtime_agrees` holds it to `time.gmtime` on 200,016 values; the conformance timestamp sweep holds it to Node |
| G5-3 | `a.indexOf(x, from)` on an array -> `_js_m_indexOf`'s list arm: the first index at or after `from` (ToIntegerOrInfinity; negative from the end, clamped at 0; +Infinity none) whose element is `===` to `x` (NaN never found, `1` is not `true`, `-0` finds `0`), else -1 | extended (strings and Buffers only) | `g5.rs` probe (10 items x 18 `from` values: undefined, ±0..100, NaN, ±Infinity, ±1.7, `'2'`, `''`, null, true) and 50,000 seeded calls; red under SameValueZero |

### Adapters (J93-3, #316 G5 a: `shiftworkcore`)

| Import | Python | Faithful because | Measured |
|---|---|---|---|
| `fromJs`, `toJs`, `reprValue` (`pyjson.ts`) | the lift into the tagged `PyValue` over the value as generated code holds it (`_js_num` of an int, a Map's keys `String(key)`, an object's in `Object.entries` order); the plain value back (`Number()` of an int as `_js_num`, an object in the Map's order); `repr()` of the untagged value | Python is the reference: pyjson.ts ports CPython's json and `repr`; the tag model is the `parseJson` row's (J89-5a) | `g5.rs`: 29 hand-picked values (±0, 2**53 - 1 and 2**53, 2**60, 1e21, NaN, ±Infinity, BigInts past 2**64, lone surrogates, integer-like keys, Maps keyed by `1`, `'1'` and `true`) and 50,000 seeded nested values, `reprValue` / `JSON.stringify(toJs(...))` / `pyTruthy` / the tag each, equal to Node's digest; red when 2**53 is taken for safe, the object is built in sorted order, or `repr` is `str` |
| `pyTruthy` (`pysem.ts`) | `bool()` of the value the tag holds (`undefined` false) | Python is the reference (pysem.ts ports CPython's truthiness) | as above; red when NaN reads false |
| `schemaError` (`contract.ts`) | `bantamkit.contract.schema_error(text, schema)`, a tagged schema untagged | Python is the reference: contract.ts ports it | `--suite shiftwork` (accounting lines), `--suite shiftwork-draft` (the draft's self-check) |
| `plan` (`workplan.ts`) | the generated `_generated/workplan.py`'s `plan` | generated from the same TypeScript, in a ts2py call of its own (its method `index` clashes in the G1-G4 call) | `--suite workplan`, `--suite shiftwork` |
| `fullSha`, `scoreValue`, `rank` (`experiment.ts`) | `bantamkit.experiment.full_sha` / `score_value` / `rank` | Python is the reference: experiment.ts is held to it by `--suite shiftwork` (#265) | `--suite shiftwork` (experimentation); the member audit's `experiment_rank` dict row (`id`, `score`, `sha`) |

The member audit (`--suite ts2py`, `lib/adaptermembers.mjs`) reads `new Date(ms).getUTC*()` as the
lowering above, not as reads off the `Date` adapter (as it reads `toISOString`), and the `rank`
entries' `id` through a new dict-producer row. Runtime names added (2): `_js_m_flatMap`,
`_js_date_utc`. Every other generated module recompiles byte for byte.

## J93-4 (#316 G5 b: `shiftwork.ts`, the I/O half of shiftwork, generated)

J93-4 compiles `runtime-ts/src/shiftwork.ts` itself in the G1-G4 call, beside J93-3's
`shiftworkcore.ts`: the read and full-schema validation, the ledger (`briefed`, `ledger`,
`recordEvent`, `frozen` / `freeze`, `clockOutLines`), the candidate, contention and budget gates,
the relay probe, `<checkpoint>.lock`, `clockOutLocked`'s log-then-commit, `status` and its archive
search, `planBatches` and the draft's write. `runtime-py/src/bantamkit/shiftwork.py` is now the
Python surface over `_generated/shiftwork.py` (signatures, constants, the tag boundary, the module
attribute `time` that stamps every line, and `_timestamp` / `_briefed` / `_ledger`). No new ts2py
rule: the first compile counted **34 refusals**, all closed in the TypeScript (Node's answers
unchanged, `npm test`) or by an adapter row:

- 8 callbacks that were not inline arrows (`.map(text)`, `.map(toJs)`, `.map(str)`, `.map(exactLine)`);
- 2 renamed imports (`budget as budgetOf`, `refusal as budgetRefusal`, `spent as spentOf`), and then
  4 local `refusal` bindings that shadowed the job budget's (renamed by destructuring);
- `Object.defineProperty` in `exactLine` (now `Object.fromEntries`, own data keys as before);
- `.write` / `.doc` read off `DraftArgs` (destructured);
- `instanceof SyntaxError` (read as `e instanceof Error && e.name === 'SyntaxError'`) and the
  adapter classes below.

Found by running the compiled module: `e.message` of an OS error (read through `pyOSErrorText`), a
Python `AssetNotFound` and CPython's symlink-loop `RuntimeError` that a compiled `catch` cannot hold
(`AssetNotFound` is built as a `_JsError` subclass of the reference's class; `realTarget` is the
`pyResolveTarget` row). The lock's wait is on `performance.now()` (the reference's
`time.monotonic()`, `storage/lock.ts`'s J90-1F reason), staleness on the wall clock as before.

### Adapters (J93-4, #316 G5 b: `shiftwork`)

| Import | Python | Faithful because |
|---|---|---|
| `loadSchema`, `loadToolAsset`, `AssetNotFound` (`assets.ts`) | `bantamkit.assets.load_schema` / `load_tool_asset`; a missing asset as a `_JsError` subclass of the reference's `AssetNotFound`; a pack that is not UTF-8 `PyUnicodeDecodeError`, not JSON `SyntaxError` | Python is the reference (assets.ts mirrors it) |
| `spawnSync` (`node:child_process`) | `subprocess.run(probe, shell=True, cwd, DEVNULL x3, timeout)`, `{status}` or `{status: null, error}` | Python is the reference (`_probe_passes`); SIGKILL at the timeout on both sides since J93-2 |
| `pyAppendText`, `pyWriteTextExclusive`, `pyWriteBytesExclusive`, `pyReadBytesEqual`, `pyOSErrorAt`, `pyResolveTarget` (`memory/pyfs.ts`) | `Path.open("a")`, `open("x")`, `open("xb")`, `read_bytes() ==`, `_at`, `_real_target` | Python is the reference: each ports the call `shiftwork.py` made |
| `parseJsonHostDepth`, `PyJSONDecodeError` (`pyjson.ts`) | `json.loads` with no depth of its own (not the `parseJson` row's 512, J89-5e), tagged | the reference read the checkpoint and the ledger with plain `json.loads`; since #316 J103-A3 (F11) the checkpoint is refused past `PARSE_JSON_DEPTH` by the `nestedDeeperThan` prescan before this reads it (the J93-2 ruling at 20,000 deep is closed), so only a ledger line reads to the host's depth |
| `checkSchema`, `PyJsonSchemaUnsupported` (`pyjsonschema.ts`) | `validator_for(s).check_schema(s)`, `SchemaError` as the class | Python is the reference (`_accounting_schema`) |
| `spent`, `CANDIDATE_DIMENSIONS` (`experiment.ts`) | `bantamkit.experiment.spent` over `exactLine`'s lines, its ints BigInts | experiment.ts is held to it (`--suite shiftwork`) |
| (J93-4R) `repoRoot`, `followUpBriefIsFile`, the draft's error path (`shiftwork.ts`; `shiftworkhost.ts` and its three NOT-a-port rows deleted) | compiled, no row of their own: `path_resolve`, `path_dirname`, `path_join`, `py_exists`, `py_join`, `py_is_file`, `py_os_error_at` | **RULED (owner, 2026-11-28: resolve paths the way the OS does).** J93-4 kept D1-D3 per side behind `shiftworkhost.ts`; J93-4R generated one implementation over rows already in these tables. D1 Node as Python (`pyJoin`, `..` left to the OS), D2 Python as Node (`path.resolve` before the walk), D3 Python as Node (the path as given); J93-4S, a trailing separator refused on both sides (`pyStatIsFile`, row below). Pinned `ruled-j93-4/*` agreeing with a literal per side (`--suite shiftwork`, `--suite shiftwork-draft`); `docs/porting.md` *The G5 divergences settled before generation* |
| `pyStatIsFile` (`memory/pyfs.ts`, J93-4S) | `stat.S_ISREG(os.stat(path).st_mode)` over the string as given, pathlib 3.12's ignored errnos (ENOENT, ENOTDIR, EBADF, ELOOP; winerror 21, 123, 1921) answering False, the rest raising | Python is the reference: `Path.is_file()` without the `Path` parse that drops a trailing separator, so `F1.md/` reaches the OS (ENOTDIR) on both sides; Node's body is `pyIsFile`'s `statSync`, which never dropped it |

`fs.openSync` takes a mode (the lock's 0o644, as open(2) is handed it) and `fs.writeSync` a string
(Node's `writeString`, one write(2) of its UTF-8). The member audit has one new dict producer,
`spawn_sync`. Every other generated module recompiles byte for byte.

## J93-P rules (#316 G5: the tag boundary's speed)

**A recursive fast pass before the iterative tag conversions.** Each answers exactly what the
J93-3 iterative function answers; the general function is unchanged and renamed.

| Function | Fast pass, over exact types | Otherwise |
|---|---|---|
| `_tagged` (adapters.py: `parseJson`, `parseJsonHostDepth`) | `_tagged_fast`: `str`, `dict`, `list`, `int`, None, `bool`, `float`, each matched by `type(...) is`; a dict a `_JsMap` whose `_entries` is a dict comprehension over `items()` (the dict's order, as `_tagged_close` builds it) | `_tagged_general` over the whole value |
| `_untagged` (adapters.py: `dumpJson`, `schemaError`, `checkSchema`, `reprValue`) | `_untagged_fast`: a plain dict whose `t` is a `str` naming one of the seven tags; a `dict` tag's `v` a plain `_JsMap` with `_keys` None (iterating it is then `_entries.items()`, each key as stored), a `list` tag's `v` a list, an `int` tag's `v` a `_JsBigInt` | `_untagged_general` over the whole value |
| `_tag` (`bantamkit/shiftwork.py`, the shim) | `_tag_fast`: as `_tagged_fast`, and a dict only when every key is a `str` | `_tag_general` |
| `_untag` (the shim) | the adapter's `_untagged_fast` | `_untag_general` |

A fast pass raises `_NotFast` for anything else, and the caller starts over with the general
function on the WHOLE value; a `RecursionError` (a value nested past the interpreter's stack, the
general functions being iterative) is caught the same way. The fast passes only read their input,
so starting over cannot change an answer or an exception. No emitter rule changes and no generated
module but `_ts2py_adapters.py` moves.

Pinned in `tools/ts2py-bantamkit/tests/j93p.rs`: 20,000 seeded values (keys `''`, `'01'`,
`'__proto__'`, lone surrogates, astral; `-0.0`, NaN, infinities, `1e21`, `5.0`, `2**53` and past
it, `2**64`, booleans) equal both ways as typed trees (`_keys`, each BigInt, a float's `repr` and
sign, each wrapper's keys), the fast pass taken on every one; refused to the general path with its
answer or exception: a tuple, a set, a dict and a list subclass, 50,000 deep, a call from a stack
eight frames short of the limit; for `_untagged` a Map with a `true` key, a `_JsMap` subclass, a
dict tag over pairs, a list tag over a tuple, an int tag over an int, a missing, unknown or
non-string tag, a non-dict node. `tests/test_shiftwork.py::test_the_tag_boundary_fast_paths_answer_as_the_general_paths`
holds the shim's pair the same way (5,000 values; a dict with an int or tuple key refused).
Mutations, each red: `_keys` unchecked; the `_JsMap` type unchecked; bool tagged as int; a value of
another type tagged; `RecursionError` not caught (either direction); the shim's str-key test
dropped; the shim's `RecursionError` not caught; the list tag's type test dropped (red because the
tuple is pinned as refused; the general path turns it into the same list). Equivalent on every input
and green: the `t` type test (a non-`str` tag matches no tag and is refused anyway).

## J94-3 (#316 G6: `skilllabel.ts`, the miner's label tokenizer, generated)

No emitter rule changes. `skilllabel.ts` is compiled in the G1-G5 call to
`_generated/skilllabel.py`, and `skillmine.py` re-exports it (`tokenize_label`, `LABEL_STOPWORDS`
as a tuple and `LABEL_STOPWORDS_EN` as a frozenset, as before; `_label_units` and
`_label_word_kept` for the tests). The five constructs the subset refused were rewritten in the
TypeScript to ones it already lowers, each the same function in Node: `WORDCHAR.test(ch)` is
`pyWordchar(ch)` (the J89-3 row); `normalize('NFKC').toLowerCase()` is `pyNfkcLower` (the J89-3
row, which is the reference's `unicodedata.normalize('NFKC', text).lower()`); `replaceAll` of a
literal is `split(literal).join(literal)`; `Array.from(s)` is `[...s]`; and `out[out.length - 1]
+= ch` is a unit gathered as a list of parts and joined once, as the reference gathers it (the
element `+=` copied the unit on every joining character, quadratic in CPython:
`test_label_units_linear_on_long_joining_runs`). A word is gathered the same way (a `+=` on a
closure's string has no in-place fast path in CPython). The `u`-flag `MARK` class moved to
`pysem.ts` as `pyMark`. Every other generated module recompiles byte for byte; `_ts2py_adapters.py`
gains `py_mark`.

### Adapters (J94-3, #316 G6: `skilllabel`)

| Import | Python | Faithful because | Measured |
|---|---|---|---|
| `pyMark` (`pysem.ts`) | `unicodedata.category(ch) in ('Mn', 'Mc')` | Python is the reference: skillmine.py's `_label_units` made this test | every code point but the surrogates: Node v26.13.0 (Unicode 17.0) and CPython 3.12 (`unidata_version` 15.0.0) class 2,530 and 2,437 as marks, and all 93 that differ are unassigned in CPython's tables (the `pyNfkcLower` drift); `--suite skill-miner` (`tokenize_label — ...` and the four `LITERAL: tokenize_label` cases per side) |

## J94-3P rules (#316 G6: the label tokenizer's speed, without a changed answer)

J94-3 measured `tokenize_label` generated at 1.6x to 10.9x the hand-written body pure and 1.1x to
3.1x compiled. cProfile of the Thai prompt put 79% of the time in the stopword scan
(`STOP_UNITS.find((w) => ... && w.every(...))`: a `_js_m_find` over 17 entries per unit, each a
lambda with a nested `_js_m_every` lambda); the rest was `_js_m_codePointAt` on every character
(its UTF-16 view lookup), and the `_js_and` / `_js_or` thunks and `_js_truthy` tests around the
two unproven adapter answers (`pyMark`, `pyWordchar`). The scan is a TypeScript shape, respelled in
`skilllabel.ts`; the other two recur in G6 (`skillfile.ts` reads `ch.codePointAt(0)` of a for-of
element and tests `pyWordchar`-style adapters; so do `statusline.ts`, `docread.ts`,
`memory/pyyaml.ts`, `memory/dreamre.ts`), so they are emitter rules. `tests/j94p.rs` pins both
against what Node v26.13.0 printed for `tests/fixtures/j94p_probe.ts`, pure and (with
`TS2PY_MYPYC`) compiled, and each fast form against the general one in Python.

- **`ch.codePointAt(0)` of a for-of element of a proven `str` is `ord(ch)`** (an index). Python
  iterates a `str` by code point, as a JS for-of iterates a string, so each `ch` is one code point:
  the number `codePointAt(0)` answers, whether `ch` is one UTF-16 unit or an astral pair (a lone
  surrogate is one unit and one code point). Only for a `const` binding of a for-of whose iterable
  is a proven `str` (`code_points`, keyed as `consts` are); a for-of over an array, or the guarded
  entry's for-of over an unproven value, keeps `_js_m_codePointAt`. Checked: every code point the
  interpreter holds through both (1,114,112, surrogates included).
- **`s.codePointAt(0)` of any other proven `str` held in a name** is `(ord(s) if len(s) == 1 else
  _js_m_codePointAt(s, 0))`: a one-code-point `s` is the case above, anything else (empty, longer,
  a surrogate pair Python holds as two code points) the helper. Not proven a number (an empty `s`
  answers `undefined`). Checked: 20,000 seeded short strings, two-code-point surrogate pairs among
  them.
- **An adapter row's `bool` contract** (`adapters::Contract::Bool`, `contract = "bool"`): the
  function answers an exact `bool` or raises, whatever its arguments, so a call is a proven `bool`:
  `if f(x):` without `_js_truthy`, and `f(x) && y` / `f(x) || y` are Python's `and` / `or` when `y`
  is one too (the J87 rule), with no thunk. Taken by two rows, `pyWordchar` and `pyMark`, whose
  adapters are `unicodedata.category(ch)[0] in "LNM"` and `unicodedata.category(ch) in ("Mn",
  "Mc")`: `in` answers a `bool`, and `category` refuses anything but a one-character `str`
  (TypeError) under either lowering. `tests/j94p.rs` compiles one source with the row and without
  its contract and pins the same answers and the same TypeError.

In `skilllabel.ts` (Node answers as before; `--suite skill-miner` and 80,000 seeded strings
against J94-3's hand-written reference, `tokenize_label` and `_label_units` both): the scan asks
`STOP_BY_FIRST` (the `STOP_UNITS` entries under their first unit, in `STOP_UNITS` order, so the
first that matches is the entry `find` picked) through `stopAt`, a counted loop; `labelUnits`
takes the run as one string (so its for-of elements are code points), keeps the newest unit in
`last` instead of reading `units[units.length - 1]`, and tests `pend`, `units` and then the join
in one `&&` (all pure, so the order is not observable); `tokenizeLabel` calls `flushWord` /
`flushRun` only when there is a word or run open (each tests that itself first).

Moved: `_generated/skilllabel.py` (its source) and `_generated/retrieval.py` (four lines: the
`pyWordchar` tests of `tokenize_v2` and `stale`, each in its typed and its guarded body, lose
`_js_truthy` / `_js_or`), and `_generated/pyyaml.py` (one line: `resolveImplicitTag`'s
`value.codePointAt(0)` of a proven `str` takes the named form).

## J94-4 rules (#316 G6: `skillfile.ts`, the skill file, generated)

`skillfile.ts` is compiled in the G1-G6 call to `_generated/skillfile.py`; `bantamkit/skillfile.py`
is now the Python surface over it (`SkillDoc` a dataclass, a codec `PyScalar` metadata value as
its Python value, `Path` answers, `SkillFileError` a `ValueError`, Node's fs `TypeError` a plain
one, the seams `_write` / `_fsync` / `_rename` / `_temp` module attributes the generated `seams`
table calls through). The first compile counted **31 refusals**; two are rules, the rest closed in
the TypeScript (Node's answers unchanged: `npm test`) or by adapter rows:

- 3 imports from `memory/factfile.ts` (`FactParseError`, `isTextKey`, `wellFormed`): rows. The
  frontmatter is read by a new export, `parseFrontmatterCodec` (on Node `parseFrontmatter`
  itself), because the `parseFrontmatter` row is the memory store's, which falls back to PyYAML
  (#315); the skill file reads with the codec alone (owner ruling 2026-11-30, Python as Node).
  `_generated/factfile.py` moves by that one function.
- the `SkillFileError` constructor (now `override name = 'SkillFileError'`, the same own
  property); `got.read` (a member name a class in the call declares: the field is `seen`);
  `.every(isTextKey)` (an arrow); `Object.values(v)` (`Object.keys(v)` and `v[k]`, the same
  order); `[HASH_KEY]: ''` (assigned after the spread: the key keeps its first place either way);
  `path.join(tmp, ...parts)` (joined one part at a time: the parts are plain, `checkRel`);
  `new Date(ms)` held in a binding (each getter on `new Date(ms)`, the J93-3 form);
  `new Uint8Array(0)` (`Buffer.alloc(0)`, a `Uint8Array` too: `writeSync` writes the same 0 bytes);
  the four seams as object methods (named module functions in a `const` table, the rule below).
- found by running the generated module: a `__proto__:` metadata key, which the compiled code
  refused (`assigning __proto__ is outside the subset`) where Node drops it (assigning a string
  to `__proto__` is ignored, an object sets the prototype; neither is an own key). `parseSkill`
  skips the key by name, the same record (owner ruling 2026-11-30 (c), Python as Node).

| # | Rule | Status | Pinned by (`tools/ts2py-bantamkit/tests/`) |
|---|---|---|---|
| G6-1 | `o.f(...)` where `o` is a module `const` bound to an object literal whose every property is `key: name` (or the shorthand) for an identifier key other than `__proto__`, and the key `f` names a module function declaration (not a generator, not shadowed) -> `o["f"](...)`: the function the key holds WHEN THE CALL RUNS, so a replacement (`seams.write = ...` in Node, `_g.seams["write"] = ...` in Python) is the one called. JS also passes `o` as `this`, which no compiled function declaration reads. A table with any other property (a value that is not a name, a spread, a computed or quoted key, a method) or a `let` keeps the refusal | new | `j94_4.rs` probe (calls before and after a replacement made by the compiled code itself) and `j94_4_only_a_table_of_module_functions_is_called_by_key`; red when the call is bound to the function the key held at import |
| G6-2 | `new Date(ms).getUTCMilliseconds()` -> `_js_date_utc(ms, "Milliseconds")`: `rest % 1000` of the UTC day split, counted back before 1970; NaN for an invalid Date (G5-2's TimeClip) | extended (G5-2's six fields) | `j94_4.rs` probe (24 instants: ±0, ±1, ±999, ±1000, ±1001, ±1.5, ±0.999, both TimeClip ends and one past, NaN, ±Infinity, year 9999's last millisecond and year 10000's first); red under `abs(ms) % 1000` |

### Adapters (J94-4, #316 G6: `skillfile`)

| Import | Python | Faithful because | Measured |
|---|---|---|---|
| `parseFrontmatterCodec`, `isTextKey`, `wellFormed`, `FactParseError` (`memory/factfile.ts`) | `_generated/factfile.py`'s `parse_frontmatter`, `is_text_key`, `well_formed` and its `FactParseError` class, imported lazily | compiled from the same TypeScript in the #315 codec call; no PyYAML fallback | `--suite skill-file` (J94-1's 63 frontmatter shapes, J94-2's rules, the five J94-2 divergences pinned equal) and J94-2's sweeps (124,896 frontmatters, 0 differ from Node) |
| `splitFactText`, `parseFrontmatterFlat` (`memory/factfile.ts`, J103-B6) | `_generated/factfile.py`'s `split_fact_text` and `parse_frontmatter_flat`, imported lazily | compiled from the same TypeScript in the #315 codec call; no PyYAML fallback. `splitFactText` is the store's and the hot index's split of a fact file (the closing fence a `---` line); `parseFrontmatterFlat` is the skill file's reader, the #120 language `parseFrontmatter` had before J103-B6 widened it, so no skill-file answer moved | `--suite codec` (`J103-B6 …`: 8 shape classes, the 1,500-fact property, `{}` pinned refused), `--suite store` (`J103-B6 …`), `--suite skill-file` unchanged (583 cases green) |
| `fs.fsyncSync` (new), `fs.mkdirSync(p)` with no options, `fs.rmSync(p, {recursive: true, force: true})`, `fs.writeSync(fd, buf, offset, length)` (widened) | `os.fsync`; `os.mkdir(p, 0o777)`; Node v26's `binding.rmSync` with `recursive` ported (`std::filesystem::remove_all` once: `lstat`, a directory's entries depth first in directory order then the directory, a symlink removed and never followed, the first failure stops it, ENOENT answering as done; CORRECTED by J94-8: Node's `remove_all` carries on past a failed entry, see *Adapters (J94-8)*); one `os.write` of `memoryview(buf)[offset:offset + length]` | Node builtin | `j94_4.rs` probe against Node (EEXIST, ENOENT, a written slice, a tree holding a symlink to a directory outside it, a symlink to a directory itself, a missing path); `--suite skill-file` `dir/undo-whose-backup-is-a-symlink` (the backup link removed, the owner's ruling) |
| a NUL in any `node:fs` path (`_node_path`) | Node's TypeError, `code` `ERR_INVALID_ARG_VALUE`, now with Node's sentence: `The argument '<arg>' must be a string, Uint8Array, or URL without null bytes. Received <inspected path>` (`oldPath` / `newPath` for `renameSync`, `existingPath` / `newPath` for `linkSync`, else `path`) | Node's `getValidatedPath` | `j94_4.rs` probe (mkdir, open, both rename arguments, rmSync, a 202-unit path cut at 128); `--suite skill-file` `dir/write-with-a-nul-in-the-name` |

Moved: `_generated/skillfile.py` (new), `_generated/factfile.py` (`parse_frontmatter_codec`),
`_generated/_ts2py_runtime.py` (`_js_date_utc`'s `Milliseconds`) and `_generated/_ts2py_adapters.py`
(the rows above). Every other generated module recompiles byte for byte.

## J94-4P rules (#316 G6: the skill file's speed, without a changed answer)

J94-4 measured the generated `skillfile` slower than the hand-written body on seven functions
(`canonical_hash` 10.6x pure, `read_state` 3.8x, `validate` 3.7x, `yaml_quote` 3.6x, `render`
3.1x, `state_bytes` 2.2x, `backup_stamp` 1.7x). Each cause was measured again (cProfile, then
the timing script) and fixed where it lives: an adapter shape in the adapter, a shape J94-5..J94-9
spell too in the emitter or the runtime, a one-off in `skillfile.ts` (Node's answers unchanged:
`npm test`, the ten `skill*` suites). `tests/j94_4p.rs` pins every emitter rule against what Node
v26.13.0 printed for `tests/fixtures/j94_4p_probe.ts`, pure and (with `TS2PY_MYPYC`) compiled, each
fast form beside an `opaque` twin, and each fast form equal to the general path it stands for in
Python over 53,221 seeded values (a surrogate pair held as two Python code points, `toString` and
`__proto__` keys, non-`str` values among them).

| # | Rule | Pinned by |
|---|---|---|
| G6-3 | `s.split(sep)` of a proven `str` by a proven `str` (no regex) is a fresh list of exact `str`s (`own`, `elem` a `str`): `_js_m_split` answers `str.split`, `list()` or `_js_from_units` parts, each an exact `str`. A for-of over it binds proven `str`s, so `line.replace(re, lit)` in its body is `_js_re_replace` and `line.startsWith(p)` is `str.startswith` | `j94_4p.rs` (`lines` against `lines_opaque`) |
| G6-4 | `s.split(sep).length` (the call written `_js_m_split(s, sep)`) is `_js_split_len(s, sep)`: for two `str`s and a non-empty separator, the count of the separator's UTF-16 units in the receiver's plus one (`str.count`, left to right, never overlapping, as `split` cuts); an ASCII separator is counted in the `str` itself (no ASCII unit is half of an astral character); anything else `len(_js_m_split(s, sep))` | `j94_4p.rs` (`parts`, and `_js_split_len` against the units split) |
| G6-5 | `s.replace(/^[C]+/, '')` / `s.replace(/[C]+$/, '')` of a proven `str`, no flag, `C` a class listing ASCII characters one by one (a space, a printable character other than `\ ] [ ^ -`, or `\t \n \r \f \v`) is `s.lstrip(C)` / `s.rstrip(C)`. Without the `m` flag `^` and `$` match only at the ends of the input in JS (Python's `$` would also match before a final `\n`: `rstrip` does not); `C` is ASCII, so each unit removed is its own code point and no surrogate pair is cut. A range, a negation, a class escape or another quantifier keeps `_js_re_replace` | `j94_4p.rs` (`lines`: `[ \t]+$` and `^[ \t.]+` over lines with tabs, dots, Thai, astral and lone surrogates) |
| G6-6 | `t += r` of a local `t`, `arith` proving `t + r` a `str`: written `t += r` (CPython's and mypyc's in-place append; `t = t + r` / `_js_cat(t, r)` copied `t` on every call, quadratic in a loop). Where `arith` wrote `_js_cat(t, r)` and `r` is a name or literal, `_js_cat`'s own test is inlined (`_JS_TRAIL_MIN <= r[:1] <= _JS_TRAIL_MAX and _JS_LEAD_MIN <= t[-1:] <= _JS_LEAD_MAX`, `""` below every bound for an empty side) and chooses `t = _js_cat(t, r)` or `t += r`; `r` a for-of code point is tested as it is. Anything else is `t = value` | `j94_4p.rs` (`append`: a lead ending `t` and a trail starting `r` join into one astral character in both) |
| G6-7 | `C[k]` of a module `const` bound to a plain object literal (every property `key: value` or the shorthand, an identifier or string key other than `__proto__`; a `dict` in Python whatever is done to it later), `k` a name proven a `str`: `C.get(k, _JS_UNDEFINED) if k not in _JS_OBJECT_PROTO_NAMES else _js_get(C, k)`, which is `_js_get`'s own first branch for that pair of types; `k` a for-of code point (type wrappers looked through) is `C.get(k, _JS_UNDEFINED)` alone, since every `Object.prototype` name is longer than one character | `j94_4p.rs` (`table`, `tableKey` with `toString`, `"`, `''`, and the opaque twin) |
| G6-8 | `n.toString(R)` of a proven index (an int in `[0, 2**52]`) and a literal radix 2, 8, 10 or 16 is `format(n, "b" / "o" / "d" / "x")`: the lower-case unprefixed digits `Number.prototype.toString(R)` writes for a whole number; any other radix keeps `_js_m_toString` | `j94_4p.rs` (`radix` 0..39 in five bases against Node; 0..4,999, 2**52 - 1 and 2**52 against `_js_m_toString`) |
| G6-9 | `Object.keys(o).sort(cmp)`, `Object` the builtin and `cmp` an adapter whose row promises `compare-codepoints` (not a local, not an arrow): `_js_sorted_keys(o, cmp)`, which is `sorted(o)` for a `dict` whose keys are all `str`s (its own keys are exactly what `Object.keys` answers; code-point order is `str`'s own `<` and no two keys tie, so the order `Object.keys` gave them is gone) and `_js_m_sort(_js_object_keys(o), cmp)` for anything else | `j94_4p_keys_sorted_by_code_point_are_sorted` (3,006 values: index-like keys, astral and lone-surrogate keys, non-dicts, an int key; an arrow, a module function and an adapter with no contract keep the general sort) |
| G6-10 | `[...s].length` of a proven `str` is `len(s)`: Python iterates a `str` by code point, so the `[*s]` the general lowering builds has `len(s)` items whatever `s` holds; the list is not built. Taken by `cpLen` here and `skilllabel.ts`'s `[...word].length` | `j94_4p.rs` (`cpLen` against Node, a lead joined to a trail by a template; the opaque twin keeps `[*s]`) |

**Runtime (no emitter rule).** `_js_lacks_surrogate(text)` is `text.encode("utf-8")` succeeding: the
strict encoder refuses exactly a code point in U+D800..U+DFFF, several times faster than the
`_JS_SURROGATE` scan it replaces in `_js_m_split` and `_js_from_units`. `_js_m_split` by a non-empty
ASCII separator of a receiver with no surrogate code point is `str.split` itself (the cuts fall
where they fall in its units, and each part is canonical).

### Adapters (J94-4P)

| Import | Python | Faithful because | Measured |
|---|---|---|---|
| `Buffer.from(s, 'utf8')` (`buffer_from`) | the strict `s.encode("utf-8")` first; only on `UnicodeEncodeError` the scan writing each U+D800..U+DFFF as U+FFFD (EF BF BD) | the strict encoder refuses exactly those code points | `tools/ts2py-bantamkit/tests/j94_4p.rs` (20,001 strings and a literal of Node's bytes) |
| `wellFormed` (`well_formed`), now `contract = "str"` | a `str` holding no surrogate code point answered as it is, else the compiled `wellFormed` | its lone-surrogate pattern matches none of such a string's units; both answers are exact `str`s or a raise | `tools/ts2py-bantamkit/tests/j94_4p.rs` (20,003 values against the compiled function) |
| `isTextKey` (`is_text_key`), now `contract = "bool"` | unchanged | the compiled function is `isinstance(construct_plain(key), str)` | `--suite skill-file` |
| `parseJsonJs` (new, `pyjson.ts`) | `json.loads` with `parse_json`'s refusals, the tags by exact type, and the value itself (no tagged tree) unless an int outside +-2**53 is present: a text with no run of 16 digits holds none; one with such a run is read with a `parse_int` of `int` that notes one | `toJs` of the tags of a `json.loads` value is that value, container for container, but for the ints `_js_num` rounds | `tools/ts2py-bantamkit/tests/j94_4p.rs` (20,009 texts, the 4,300-digit `ValueError` included) |
| `dumpJsonJs` (new, `pyjson.ts`) | `json.dumps` of `_js_lifted(v)`; for a value the lift refuses, `dump_json(from_js(v), o)` itself | the lift builds what `untag(from_js(v))` is | `tools/ts2py-bantamkit/tests/j94_4p.rs` (20,006 values with four option sets) |

In `skillfile.ts` (Node answers as before: `npm test`, the ten `skill*` suites, and each respelling
against the form it replaced on Node): `hasSteps` one pass (only a line starting `#` is tested
against `HEADING_BREAK`; a non-blank line is one whose leading `[ \t]` run is not all of it);
`validate` reads the record's four fields once, in the order the rules read them, and judges them in
`validateFields`, whose three strings are proven `str`s; `render` reads `doc.metadata` once;
`yamlQuote` answers `"s"` at once for a string `QUOTE_CHANGES` finds nothing in (an `ESCAPES` key, a
control, C1, an `ESCAPED` code point, any surrogate unit), and otherwise gathers parts and joins once
(checked on Node against the old loop over every code point and 300,000 seeded strings, 0 differ);
`backupStamp` is `toISOString()` less `-` and `:` (`parseNow` answers years 1-9999 only, which
`toISOString` spells `YYYY-MM-DDTHH:mm:ss.sssZ`; 200,010 instants against the old field-by-field
form, 0 differ); `canonicalHash` takes the front lines in a for-of instead of `.map`, so each line
is a proven `str`; `readState` / `stateBytes` call `parseJsonJs` / `dumpJsonJs`. The mirrored
`yamlQuote and hasSteps answer as their one-pass forms must` tests (Node and pytest) pin the
respellings' edges.

## J94-5 rules (#316 G6: `skillhost.ts` and `skillaudit.ts`, the host facts and the catalogue audit, generated)

`skillhost.ts` and `skillaudit.ts` are compiled in the G1-G6 call to `_generated/skillhost.py` and
`_generated/skillaudit.py`; `bantamkit/skillhost.py` and `bantamkit/skillaudit.py` are now the Python
surface over them (the frozen dataclasses `UsageScan`, `Gathered`, `Audit`, `Finding`, `Omission`,
the `_Skill` record and its properties, keyword arguments for the one options object, dicts handed
over as Maps, `os.PathLike` roots, `_jsonl_files` answering `Path`s for the miner, `_walk` / `_load`
/ `_scan` for the tests; `SkillAuditError` is the generated class, a `bantamkit.client.BantamError`).
The first compile counted **73 refusals** (40 skillhost, 33 skillaudit); one is a rule, the rest
closed in the TypeScript (Node's answers unchanged: `npm test`, the ten `skill*` suites) or by
adapter rows:

- five classes' parameter properties (`constructor(readonly x)`, 23 fields, 31 refused reads)
  as declared fields assigned in the constructor; 2 default imports (`import fs from`) as namespace imports; 11 `path.join` calls
  through them, and 3 spreads of a non-array (`join(root, ...rel)`) joined one part at a time
  (`joinAll`, which starts from `path.join(root)`: `normalize` is idempotent, so the answer is the
  one-shot join's); `Object.prototype.hasOwnProperty.call` as `Object.hasOwn`; 5 computed keys
  (`SEVERITY`) as `Object.fromEntries`; 3 destructured parameters and 3 non-arrow callbacks as
  arrows; `r instanceof Map` as two functions (`sortedRecord`, `sortedMapRecord`); a local `own`
  shadowing the module's (`ownRoots`); `pending.shift()` / `unshift(...)` as a recursive `visit`
  pushing `[rel, files]` before its sorted subdirectories (the same depth-first order, gathered
  before the callers read it: nothing they do between two listings writes a file);
- `r.label` read as a value: `memory/retrieval.ts`'s classes declare a `label()` METHOD and ts2py
  decides by name (J86-R), so the label is read by a key held in a binding (`labelOf`, the same
  own-property read on Node);
- the `u`-flag classes and the `PY_WS_CLASS` substitution moved to `pysem.ts` as `pyIsAlpha`,
  `pyHasAlnum` and `pyStartsWithSpace` (rows below).

| # | Rule | Pinned by |
|---|---|---|
| G6-11 | `ns.f.g(...)`, `ns` a namespace-imported module (not a local): the module's adapter row named `f.g`, called with the arguments as given (`fs.realpathSync.native(p)` -> `realpath_sync_native(p)`); no such row is the refusal `ns.f(...)` gives (`<module> function f.g: no declared adapter`). `lib/adaptermembers.mjs` files the `.native` read under the compile-time lowerings | `tools/ts2py-bantamkit/tests/j94_5.rs` (the probe against Node, `fs.promises.readFile` and `fs.realpathSync.other` refused; red when the rule is bound to the JS walk: `cross -> deep/..` answers `<dir>` there and `<dir>/real` from realpath(3)) |

**Runtime (no emitter rule).** `buf.indexOf(value, offset)` and `buf.includes(value)` take a
non-empty Buffer `value` (node_buffer.cc `IndexOfBuffer`: the offset rule of the number form; an
empty Buffer is outside the subset), and `buf.lastIndexOf(byte, offset)` searches back
(`IndexOfOffset` with `is_forward` false: NaN or missing the whole buffer, a negative offset counted
from the end and -1 before the start, one past the end the whole buffer), on a Buffer and on a
`subarray` (a `memoryview`). Pinned in `j94_5.rs` (23 searches against Node; red under an
off-by-one bound, an ignored offset, and `includes` taking the string path).

### Adapters (J94-5, #316 G6: `skillhost`, `skillaudit`)

| Import | Python | Faithful because | Measured |
|---|---|---|---|
| `fs.realpathSync` (new) | Node v26's JS `realpathSync` ported statement for statement on POSIX: `path.resolve`, an `lstat` walk from `/`, a link `stat`ed then `readlink`ed once per `dev:ino` (decoded as Node decodes a name), resolved against the part before it and the walk restarted, `reachedPipeOrSocket` stopping it; CPython's strict `ntpath.realpath` on Windows (unmeasured) | Node builtin | `j94_5.rs` probe against Node (live, relative, absolute, dangling and looping links, `cross -> deep/..`, a link to a FIFO with a tail, a missing tail, a file used as a directory); red as `os.path.realpath(strict=True)` and without the pipe stop |
| `fs.realpathSync.native` (new, G6-11) | `_realpath_native` (the `nodeRealpath` row's realpath(3) through ctypes) of the path as `_node_path` hands it over | Node builtin; owner ruling 2026-11-29 (J94-1 item 25, paths: Python as Node) for the case-variant spelling | `j94_5.rs` probe; `--suite skill-host` `case/gather-cwd-a-case-variant-of-the-home` (the hand-written Python, `os.path.realpath`, listed a `project` root there; Node and the generated Python do not); red as the non-strict `os.path.realpath` |
| `fs.readdirSync(p, {withFileTypes: true})` (widened), `fs.Dirent` (new class) | `os.scandir`: `name`, and the type from `is_symlink()`, `is_dir(follow_symlinks=False)`, `is_file(follow_symlinks=False)` (`d_type`, an `lstat` where the directory reports none); a non-ASCII listing decoded as the `readdirSync` row decodes it. CORRECTED (J95-J): on Windows an entry that is a name-surrogate reparse point (`_nt_link` of `entry.stat(follow_symlinks=False)`, the entry's cached find data, no system call) is a link, where `DirEntry.is_symlink()` is false and `is_dir(follow_symlinks=False)` true for a junction (CPython 3.11 through 3.14); libuv's `scandir` types an entry with FILE_ATTRIBUTE_REPARSE_POINT `UV__DT_LINK`. CORRECTED AGAIN (J95-F, owner ruling W1 2026-12-05): ANY reparse point is a link, in libuv's order (FILE_ATTRIBUTE_DEVICE, then FILE_ATTRIBUTE_REPARSE_POINT, then FILE_ATTRIBUTE_DIRECTORY, else a file), so a cloud placeholder, a dedup file and an app execution alias are links too. Unmeasured on Windows (faked find data in `test_ts2py_rm_sync_windows.py`, red on J95-J's test) | Node builtin (`getDirents`); libuv 1.52.1 `src/win/fs.c` `fs__scandir` | `j94_5.rs` probe (a file, a directory, links to each, a dangling link, a FIFO, accented and astral names; APFS refuses a name that is not UTF-8, so the decode is the `readdirSync` row's, not re-measured); red when a link is typed by what it names, and with no link type |
| `pyStartsWithSpace`, `pyIsAlpha`, `pyHasAlnum` (`pysem.ts`, new, `contract = "bool"`) | `s[:1].isspace()`, `ch.isalpha()`, `any(c.isalnum() for c in s)`; anything but a `str` refused (TypeError) | Python is the reference: skillaudit.py's fold test, `_is_letter` and `_has_content` | every code point but the surrogates, Node v26.13.0 (Unicode 17.0) against CPython 3.12.13 (15.0.0): the space test 29 and 29, equal; `\p{L}` 145,672 against `isalpha` 136,104 and `[\p{L}\p{N}]` 147,596 against `isalnum` 137,935, and every one of the 9,568 and 9,661 that differ is unassigned in CPython's tables (the `pyNfkcLower` drift); `--suite skillaudit` (the phrase and fold cases) |

Moved: `_generated/skillhost.py` and `_generated/skillaudit.py` (new), `_generated/_ts2py_runtime.py`
(the Buffer searches) and `_generated/_ts2py_adapters.py` (the rows above). Every other generated
module recompiles byte for byte.

## J94-5P rules (#316 G6: the skill audit's and the host facts' speed, without a changed answer)

J94-5 measured the generated `skillaudit` and `skillhost` slower than the hand-written bodies on six
functions (pure: `unwrap_scalar` 4.84x, `phrases` 3.66x, `count_skill_usage` 1.47x, `gather`
1.42x, `audit` and `scan_roots` over 300 skills 1.37x and 1.35x). The causes were measured again
(cProfile, then the timing script) and fixed where they live. `unescape` and `scalarClose` walked
the value one UTF-16 unit at a time (`_js_add` per unit, `_js_num` / `_js_str` index arithmetic),
and `delimiters` walked a code-point array the same way; even the best per-unit lowering
(`t += r` in place and an int index, written by hand) measured 71.5 µs against the hand-written
23.9 µs for `unwrap_scalar` (3.0x), so those three became TypeScript respellings that split and
match instead of walking (Node's answers unchanged, below). The 300-skill rows were those three
functions. `count_skill_usage` and `gather` (which is `count_skill_usage` on that bed) spent the
difference in `_candidate_lines`' Buffer searches (`_js_buffer_index_of`'s ToNumber /
ToIntegerOrInfinity steps on every call) and in `own(o, k)`. `tests/j94_5p.rs` pins the rules
against Node v26.13.0 for `tests/fixtures/j94_5p_probe.ts`, pure and (with `TS2PY_MYPYC`)
compiled, each beside an `opaque` twin, and each fast form against the general path in Python
over 272,073 seeded checks; `j94_5p_each_runtime_piece_goes_red` mutates each runtime piece.

| # | Rule | Pinned by |
|---|---|---|
| G6-12 | `Object.hasOwn(o, k) ? o[k] : undefined`, `Object` and `undefined` the builtins, `o` the same name in the test and the read and `k` the same name or string literal (nothing in the expression runs code between them, so each is read once): `_js_own_get(o, k)`, which is `o.get(k, _JS_UNDEFINED)` for a `dict` and a `str` key (an own key's value, else `undefined` without reading `Object.prototype`) and otherwise the test and the read as the general lowering writes them (`_js_get(o, k) if _js_object_has_own(o, k) else _JS_UNDEFINED`, refusals and errors included). `skillhost.ts`'s `own`; `skillinstall.ts` and `skillpromote.ts` spell it too | `j94_5p.rs` (`ownOf`, `ownLiteral` against Node: a `JSON.parse`d object owning `__proto__` and `toString`, a literal owning `constructor`, the `Object.prototype` names it does not own; `_js_own_get` against the general form over dicts, lists, strings, numbers, `null`, `undefined`, a Map and a Set by 24 keys) |
| G6-13 | `xs.slice(a, b)` of a proven list is a fresh list of the receiver's own elements (`contents_fact`: `list`, `own`, the receiver's `elem`), so `.join(sep)` of it is `_js_list_join` (`"".join`, then `_js_from_units`, which makes a lead and a trail joined side by side one code point; a non-`str` element takes `_js_m_join` itself). `[...s].slice(0, n).join('')` is how `skilldraft.ts` and `skillinstall.ts` cut text | `j94_5p.rs` (`head`, `middle`, `glued` against Node, a lead and a trail glued; `_js_list_join` of a slice against `_js_m_join` over 3,000 seeded split lists and three separators) |

**Runtime (no emitter rule).** `_js_buffer_index_of(buf, search, offset)` answers a non-empty
`bytes` needle or a byte number 0..255, with no offset or a whole offset >= 0, at once
(`buf.find(search, offset)`, -1 at or past the end; a `memoryview` copied first, as before): every
step of the general path leaves those arguments as they are. `_js_buffer_last_index_of(buf, byte,
offset)` likewise for a byte 0..255 and no offset or a whole offset >= 0 (`rfind` up to the offset
clamped to the last index, -1 in an empty buffer). Pinned in `j94_5p.rs` against the general path
(the same search with the offset or the byte as a float, or the needle as a `bytearray`) over
1,500 seeded buffers as `bytes`, `bytearray` and a `memoryview` into a wider buffer, every offset
from 0 to two past the end and none; red when the offset is ignored, when a `subarray` is searched
in its whole buffer, when `lastIndexOf` stops one short, and under J94-5's two mutants of the
general path (`indexOf` from 0, `lastIndexOf` strictly before the offset). The fast path answers
`j94_5.rs`'s probe searches now, so that test's two Buffer mutants mutate the fast path's lines.

### Adapters (J94-5P)

| Import | Python | Faithful because | Measured |
|---|---|---|---|
| `pyStartsWithAlpha`, `pyEndsWithAlpha` (`pysem.ts`, new, `contract = "bool"`) | `s[:1].isalpha()`, `s[-1:].isalpha()`; anything but a `str` refused (TypeError) | Python is the reference (`_is_letter` of the code point either side of a `'`); on Node `/^\p{L}/u` and `/\p{L}$/u`, so a pair is one code point and a lone surrogate no letter | `tools/ts2py-bantamkit/tests/j94_5p.rs` (28 texts against Node; against `py_is_alpha` of the first and last code point over every code point and 20,000 seeded texts; red when either reads the wrong code point). Every code point but the surrogates, Node v26.13.0 against CPython 3.12.13 (Unicode 15.0.0): 145,672 letters at either end on Node (the same set for both functions) against 136,104 `isalpha`, and each of the 9,568 that differ is unassigned in CPython's tables, `pyIsAlpha`'s drift |

In `skillaudit.ts` (Node answers as before: `npm test`, the ten `skill*` suites, and each
respelling against the form it replaced on Node over 300,000 seeded strings of quotes, backslash
runs, letters, Thai, astral letters and symbols, lone surrogates, line terminators and combining
marks, 0 differ): `unwrapScalar` is two whole-value patterns, `WHOLE_DOUBLE`
(`^"[^"\\]*(?:\\(?:["\\]|[^"\\])[^"\\]*)*"$`) and `WHOLE_SINGLE` (`^'[^']*(?:''[^']*)*'$`), the
scan's token loop unrolled (tokens disjoint by their first unit, so the scan's way through is the
only one, and `$` is the end of the input); a `"` scalar's content is split at `\\` and each piece's
`\"` resolved (a backslash run pairs from its first unit, as the scan read it); `phrases` splits at
`"` (always a delimiter) and at `'`, putting back each `'` whose neighbours are letters
(`betweenApostrophes`), and takes every other text (`pairTexts`). The mirrored `unwrapScalar and
phrases answer as the per-unit scans they replaced` tests (Node and pytest) pin the edges, and a
corpus of 100,098 strings (every escape form, lone and astral units, ASCII) answers the same from
the generated Python and Node (0 differ, by UTF-16 units).

Moved: `_generated/skillaudit.py` (the respellings, the new rows), `_generated/skillhost.py`
(G6-12), `_generated/hotindex.py` (G6-12: `HotIndex.lens`), `_generated/component.py` and
`_generated/retention.py` (G6-13: a code-point slice joined), `_generated/_ts2py_runtime.py` and
`_generated/_ts2py_adapters.py` (the pieces above). Every other generated module recompiles byte
for byte.

## J94-6 (#316 G6: `memory/skills.ts`, the read-only `[skill]` recall layer, generated)

`memory/skills.ts` is compiled in the G1-G6 call to `_generated/skills.py`; `bantamkit/memory/skills.py`
is now the Python surface over it (`SkillStore` with `Path` roots, `Fact` / `Pool` dataclasses
through the store shim's `_fact_in` / `_fact_out` / `_pool_out`, the reference's
`(facts, {name: phrases})` offer with each phrase a tuple, the static `fire`, the Python-only
`snapshot()`; `promoted_names` a frozenset, `triggers_of` tuples; `TRIGGERS_KEY`, `TRIGGERS_ENV` and
`TRIGGERS_TOP` importable here as before, now the generated module's own). `memory/component.py`'s
`_store_in` hands the generated component a shim's `_core`, and `_store_out` gives a generated
`SkillStore` the component built its shim (`SkillStore._of`), as `NativeStore` is handled. The six
G3 adapter rows (`SKILL_LAYER`, `SkillStore` and its seven methods, `skillRoots`, `triggersEnabled`,
`isSkillStore`, `fireOn`) are deleted from `ts2py.toml` and `adapters.py`: the component's import
of `./skills.js` resolves inside the call (`from .skills import ...`), and `_generated/component.py`
moves by that import and by the `bool` facts it now has of `isSkillStore` and `triggersEnabled`
(`_js_truthy` / `_js_or` gone around them). `lib/adaptermembers.mjs` drops its `SkillStore` row.

The first compile counted **5 refusals**, no rule; all closed in the TypeScript (Node's answers
unchanged: `npm test`, the ten `skill*` suites) or by one adapter row:

- `import { frame } from '../replynative.js'`: a row (below).
- `/^[\s\S]+\.(?:tmp|old)-[0-9]+-[0-9]+$/` (`[\s\S]`, refused as in J90-3): `notASkillDir(n)`, the
  last two `-` parts digit runs (`/^[0-9]+$/`) and what is before them longer than four units and
  ending `.tmp` or `.old`. A digit run holds no `-`, so the regex's two runs are exactly those
  parts; the same answer as the regex on Node over 300,014 seeded names (14,782 matched), pieces of
  the pattern, line terminators, astral characters and lone surrogates among them.
- `Object.prototype.hasOwnProperty.call(entry, 'promoted')` as `Object.hasOwn(entry, 'promoted')`.
- two `skipped?.push(...)` as `if (skipped != null) skipped.push(...)` (native.ts's spelling).

| # | Rule | Pinned by |
|---|---|---|
| (none) | no emitter or runtime rule: the module compiles with the G1-G6 rules as they stand | `tools/ts2py-bantamkit/tests/g3_store.rs` `j89_6_component_compiles_with_the_g3_call` (the component imports the skill layer from `.skills`, the skill layer imports `frame` from the adapters); F4 and `test_ts2py_fresh.py` (the bytes) |

**J93-PF.** No generator expression in `_generated/skills.py` holds a lambda (`any(_same(user, r) for
r in roots)` holds none; the listing's `&&` thunk is in a list comprehension, which mypyc compiles
correctly); the compiled gate runs it.

### Adapters (J94-6, #316 G6: `memory/skills`)

| Import | Python | Faithful because | Measured |
|---|---|---|---|
| `frame` (`replynative.ts`, new, `contract = "str"`) | `bantamkit.replynative.frame` of a `str`; anything else refused (TypeError) | Python is the reference: replynative.ts ports `replynative.py`, every regex written to mean the same in `re`; the call the G3 `fireOn` row made | `--suite reply-native` (`frame+classify` over the prompt table), `--suite hooks`, `--suite skill-layer`, the #301 trigger tests in `test_memory_skills.py` |

**Moved toward Node (not ruled).** The hand-written `_NOT_A_SKILL_DIR` was `.+` with `fullmatch`, and
`.` stops at a line feed, so a set-aside directory whose `<name>` held an LF (`a\nb.tmp-1-2`) was
listed, read and named in `skipped` (`count` one more); Node's `[\s\S]+` leaves it out silently,
and so does the generated Python. Pinned equal in `--suite skill-layer`
(`store/set-aside-names-with-line-terminators`); reported to the owner (J94-6).

**J94-2 items 13 and 14, flipped.** Item 13 (`store/symlink-loop-entry`): the generated `isDir`
answers false for a looping entry and the layer offers the rest, as on Node; the pin is `{nd}`.
Item 14 (`roots/store-path-with-dot-dot`) was the harness, not the runtimes: `skill_j94.mjs` joined
the store path with `path.join`, which collapsed `..` before `skillRoots` saw it, while the
reference got `str(root / p)`. `skillRoots` keeps `..` (`pyParent` is `PurePath.parent`), as
`skill_roots` does: both answer the user root alone when handed the same string. The harness now
hands `skill_roots` the path as spelled on both sides (`raw`), and the pin is `{nd}` holding that
agreed answer (the old `py` literal), not J94-2's `nd`.

**`SkillStore.fire` compared (new).** No suite compared the trigger choice across the runtimes (the
#301 tests were per side), so a mutation of the generated `fire` stayed green in `--suite
skill-layer`. Eight `fire/*` specs in `skill_j94.mjs` (a `fire` step on both harness sides) now pin
the longest trigger then the name, a shown and a promoted skill never firing, a one-token phrase,
the order of a run, Thai and astral tokens, and the sixth phrase not read.

Moved: `_generated/skills.py` (new), `_generated/component.py` (the import and the `bool` facts) and
`_generated/_ts2py_adapters.py` (the rows above). Every other generated module recompiles byte for
byte.


## J94-7 (#316 G6: `skilldraftcore.ts`, the synchronous half of the skill drafter, generated)

`skilldraft.ts` was split in two, statement for statement (Node's answers unchanged: `npm test`, the
ten `skill*` suites). `skilldraftcore.ts` (new) holds every synchronous name: the bundle, the prompt,
the gate and its helpers, `endpointConfig` / `targetRoot` / `activeDrafter`, `draftsLog` / `logLine`
/ `promptSha256`, the tune's `improveBundle` / `improvePrompt` / `spliceDescription` /
`improveCheck`; it is compiled in the G1-G6 call to `_generated/skilldraftcore.py`. `skilldraft.ts`
re-exports it (`export *`) and keeps the async half, NOT compiled: `Drafter`, `Unreachable`, the
three drafters (`ask` awaits the MCP client's sampling or `client.ts`), `defaultChain`, and the two
X5 walks `draft` and `improve`, which await them. No `async`, `await` or `client.ts` is lowered
(ts2py refuses all three): `client` is reached only from the uncompiled half, as the G4 retention
child keeps its awaited half in `storage/retentionmain.ts`. Node's importers (`skillinstall.ts`,
`skillmine.ts`, `skillpropose.ts`, the tests, the suites) still import `./skilldraft.js`; a unit
that compiles one of them must import the synchronous names from `./skilldraftcore.js` (and cannot
compile a call to `draft` or `improve`).

`bantamkit/skilldraft.py` is the shim: the constants and every synchronous function call the
generated module (a `Mapping` handed over as a dict, a path as `os.fspath`), converting at the
crossing (`(system, user)` tuples, `evidence_ids` a `set`, `TUNE_KINDS` a tuple, `GateResult` /
`DraftOutcome` dataclasses with `skillfile.SkillDoc`, `drafts_log` a `Path`, the generated skill
file's refusal as `skillfile.SkillFileError`). The drafters, `default_chain`, `draft` and `improve`
stay in the shim, synchronous, each walk the Node walk over the generated pieces.

The first compile of `skilldraft.ts` as it stood counted **19 refusals**, no rule. Thirteen are the
async half, moved out (two async methods, two async functions, two `await`s, six `d.label` reads of a
drafter's getter, the `client.ts` import); the other five, and one met by the first test run, were
closed in the TypeScript or by two adapter rows:

- `const prompt = ...` inside `bundle` shadows the exported `prompt`: renamed `cut`.
- `/\[([^[\] \t\r\n\f\v]+)\](?!\()/g` (an unescaped `[` in a class, `\f` / `\v`): the same class as
  `[^\[\] \t\r\n\x0c\x0b]` (an identity escape without the u flag; the same two code units).
- `items[items.length - 1] += ...`: `const last = items.length - 1; items[last] = ...`.
- `item.matchAll(CITE)`: `item.match(CITE) ?? []`, each whole match `[` + group 1 + `]`, so group 1
  is the match without its two brackets (the same ids in the same order).
- and, met by the first test run: `fs.writeFileSync(p, Buffer.from(text, 'utf8'))` as
  `fs.writeFileSync(p, text, 'utf8')` (the bytes Node writes for both; the row lowers the second).
- `fs.mkdtempSync`, `os.tmpdir`: two rows (below).

| # | Rule | Pinned by |
|---|---|---|
| (none) | no emitter or runtime rule: the module compiles with the G1-G6 rules as they stand | F4 and `test_ts2py_fresh.py` (the bytes); `--suite skill-draft` |

**J93-PF.** No generator expression in `_generated/skilldraftcore.py` holds a lambda (its three
lambdas are `_js_m_map` / `_js_m_filter` callbacks in function bodies); the compiled gate runs it.

### Adapters (J94-7, #316 G6: `skilldraftcore`)

| Import | Python | Faithful because | Measured |
|---|---|---|---|
| `tmpdir` (`node:os`) | TMPDIR, TMP, TEMP (the first set and not empty), else `/tmp`; one trailing `/` cut from a text longer than one character | Node v26's lib/os.js on POSIX; no writability test and no fallback, where `tempfile.gettempdir` tries TMPDIR, TEMP, TMP, tests each and falls back to `/tmp`, `/var/tmp`, the cwd. Windows (TEMP, TMP, `%SystemRoot%\temp`) unmeasured | `tests/j94_7.rs` over twelve environments, red under the CPython order, every trailing slash cut, and `gettempdir` |
| `mkdtempSync` (`node:fs`, no options) | `prefix` + six of `[A-Za-z0-9]`, `os.mkdir(path, 0o700)`, a taken name drawn again; any other failure CPython's OSError of that errno with `<prefix>XXXXXX` as its filename; a NUL Node's TypeError | libuv's `uv_fs_mkdtemp` (mkdtemp(3)); the name made never reaches an answer (the draft root is removed and only skill names are reported) | `tests/j94_7.rs`: the mode, the name's shape, ENOENT / ENOTDIR / EACCES, red under the default mode, eight characters and `tempfile`'s fallback; `--suite skill-draft` (`J94-7 edge: the gate under ...`) |

**Moved toward Node (not ruled; the J94-7 report lists each).** Pinned in `--suite skill-draft` as
agreeing `J94-7 edge` cases with per-side literals; each goes red with the hand-written module back:
the gate under an unwritable, missing or file TMPDIR (Python fell back and answered; it now raises
EACCES / ENOENT / ENOTDIR as Node throws); the drafts log of a home spelled with `..` or a leading
`//` (`pathlib` kept them; `path.join` collapses them, so a walk whose home is `<link>/../h` logs
under the lexical `h`); a record whose `evidence` or `pitfalls` is a number or a bool (Python raised
TypeError; it is read as none); a tune count that is `None` or a bool (Python printed `None` /
`True`; Node's `?? 0` and `String`). Python-API shapes Node's types exclude moved with them, not
pinned: `evidence_ids` of a mapping without `evidence` raises, an evidence entry that is no dict
adds `undefined`, `bundle_json` of a tuple value is refused, a count `2.0` / `-0.0` / `nan` prints
`2` / `0` / `NaN`.

Moved: `_generated/skilldraftcore.py` (new) and `_generated/_ts2py_adapters.py` (the two rows). Every
other generated module recompiles byte for byte.

## J94-8 (#316 G6: `skillinstallcore.ts`, `skillminecore.ts` and `skillpromote.ts`, one call)

The installer, the miner and promotion import one another (`{skillinstall, skillmine,
skillpromote}` is a strongly connected component), so the three are compiled in the G1-G6 call
together, the J90-2 rule writing each in-call cycle import late. `skillinstall.ts` and
`skillmine.ts` were split statement for statement as J94-7 split the drafter (Node's answers
unchanged: `npm test`, the ten `skill*` suites): `skillinstallcore.ts` (new) holds every name but
`improveStep`, which awaits the tune's drafter (`skilldraft.improve`); `skillminecore.ts` (new)
holds every name but the once-a-day walk `daily` / `dailyRun`, which awaits `draft` and
`improveStep`. `skillinstall.ts` / `skillmine.ts` re-export their core (`export *`) and keep the
awaited half, NOT compiled; the core files import each other and `./skilldraftcore.js`. The
helpers `improveStep` reads are exported from `skillinstallcore.ts` for it (so Node's
`skillinstall.js` surface grows by them). `bantamkit/skillinstall.py`, `skillmine.py` and
`skillpromote.py` are the shims; `improve_step` and `daily` stay hand-written there over the
shim's names, with the private helpers only `improve_step` reads.

The first compile counted **197 refusals** (163 once the async halves were split out, none of them
`async` or `await`). Two are rules; the rest were closed in the TypeScript (Node's answers unchanged) or by adapter rows:

- the async halves (3 async functions, 4 `await`s, the `skilldraft.js` imports of `draft`,
  `improve`, `defaultChain`): split out, above; the synchronous drafter names imported from
  `./skilldraftcore.js`;
- 4 default imports (`import fs from`) as namespace imports (`crypto.createHash` as the named
  `createHash`), which closed every `path.*` / `fs.*` builtin-call refusal but the adapter rows below; 3 renamed imports / exports
  (`undo as undoDir`: `skillfile.ts` exports `undoDir`, a wrapper, since `skillinstall` exports its
  own `undo`; `render as renderSkill`: `render`; `liveText as _liveText` / `tally as _tally`:
  `skillpropose.ts` imports `liveText` / `tally`); 3 Error constructors as `override name`;
- 9 computed keys and one integer-like key (`'1'` in `versions`) as properties written one by one
  in the literal's order (`firstVersions`, `zeroCounts`, `pieceCounts`, the files of an install,
  the trigger metadata); `num /= g` as `num = num / g`;
- 24 reads of a key a class of the call or the JS builtins name as a method (`r.at`, `r.link`,
  `i.names`, `p.repo`, `t.test`, `m.index`, `s.events`, `c.entries`) through a key held in a
  binding (`AT`, `LINK`, ...; J94-5's `labelOf`, the same own-property read on Node);
- 4 arrows defined in a loop (`inside` hoisted as `within(at, mark, start)`; two `forEach`
  pairs as counted loops, `return` as `continue`); 4 destructured `for-of` heads (`[name, [n,
  add]]`) as a binding destructured in the body; `.findIndex` as a loop (`lineIndex`); `.flat()`
  and `Object.values` as loops over keys; `.map(Number)` and `Math.max(n, ...known)` as a loop;
  two spreads of a parameter as a copy first; `path.join(root, ...parts)` and `...HOOK_LOG`
  joined one part at a time (the parts are plain names; `normalize` is idempotent);
  `Array.from(s)` as `[...s]`; `s.startsWith(x, i)` as `s.slice(i, i + x.length) === x` (and
  `s[i] === '\\' && s[i + 1] === '\n'`); `turn.subjects ??= {}` spelled out; `lstat(p)?.isX()`
  as a binding; `(opts.symlink ?? defaultSymlink)(...)` through a binding; shadowing locals
  renamed (`transcripts`, `meta`, `close`); two parameter properties as declared fields;
- five regexes ts2py refuses as functions equal to them: `TURN_ID` (the `u` flag and `[\s\S]`:
  the last `#`, one to eight code points before it, `turnId`), `CHECKPOINT` /
  `BUNDLE_CHECKPOINT` (`[\s\S]+`: `checkpointMatch`, `bundleCheckpoint`), the run-time `CUT`
  pattern (`cutTags`: from the left, the first `<tag>`, cut through the first `</tag>` after it
  or to the end), the sticky `HEREDOC` with its backreference (`heredocAt`, read left to right:
  no optional piece can be followed by what it starts with, so the pattern never backtracks);
  `PATH_SPLIT` spelled with `\x0c\x0b` and an escaped `[` (J94-7's CITE); the `.normalize('NFKC')
  .toLowerCase()` of `isCorrection` as `pyNfkcLower` (Python is the reference: `unicodedata`);
- `e instanceof Error && typeof e.code === 'string'` (skillpromote's `isOsError`, inline in the
  judge's rollback) as `isOsError` of a new module `oserror.ts`, reached by an adapter row: an fs
  failure is CPython's OSError in the generated Python, which no compiled class test sees.

| # | Rule | Pinned by (`tools/ts2py-bantamkit/tests/`) |
|---|---|---|
| G6-14 | `delete o[k]` / `delete o.k` (no optional chain) -> `_js_delete(o, k)`: on a plain object (`dict`) the own key, as `_js_put` spells it (`str`, or `_js_str` of anything else), popped if there, and `true` either way (JS answers `true` for a missing or configurable own property; a plain object's own data properties are configurable); written again later the key is appended last, where JS puts a re-added property. A nullish receiver is Node's TypeError (`Cannot convert undefined or null to object`); any other receiver (an array, a class instance, a Map) is outside the subset; `delete` of anything but a member is refused at compile time | `j94_8.rs` probe (a key deleted and written again, a missing key, a nested object's key, a key named by a number, `__proto__` as an own key of a parsed object) against Node; red when the key is kept as `undefined` and when a missing key answers `false` |
| G6-15 | `class C extends B`, `B` imported from a compiled module of the same call: an Error class when `B` extends `Error`, or another Error class of its module or one it imports, closed over the call before lowering (`ModuleExports::error_classes`, `lib.rs`); C is then a subclass of the generated `B` with the Error face (`override name`, `message`). A class extending any other imported class, one of a module outside the call, or one imported through an import cycle (bound only after the body, J90-2's late import) keeps the refusal | `j94_8.rs` probe (`LeafError extends MidError extends BaseError` across two modules: `instanceof` each, `name`, `message`, a `catch` telling them apart) against Node; `j94_8_only_an_imported_error_class_is_extended`; `g4.rs` `j90_2_an_import_cycle_refuses_a_name_read_at_import` (an Error class through a cycle still refused) |

**Runtime (no emitter rule).** `_js_delete`, above.

**J93-PF.** No generator expression in `_generated/skillinstallcore.py`, `skillminecore.py` or
`skillpromote.py` holds a lambda (an `ast` walk of the three: 0); the compiled gate runs them.

### Adapters (J94-8, #316 G6: `skillinstallcore`, `skillminecore`, `skillpromote`)

| Import | Python | Faithful because | Measured |
|---|---|---|---|
| `assignOwn` (`pyjson.ts`, new) | `target.update(source)` over two dicts | Python is the reference (`dict.update`, `__proto__` a key) | `j94_8.rs` probe (a parsed `__proto__` key kept; red as `Object.assign`'s drop) |
| `pyLstrip` (`pysem.ts`, new, `contract = "str"`) | `s.lstrip()` | Python is the reference (`str.lstrip()`, pysem's measured 29-character set) | `--suite skill-miner` (`is_correction`) |
| `isAgentId` (`touch/log.ts`, new export, new row, `contract = "bool"`) | `touch.log.AGENT_ID.fullmatch(s)` | Python is the reference: touch/log.ts (G7) ports touch/log.py | `--suite skill-install`, `--suite skill-improve` (the #266 join) |
| `findRepo`, `relPath` (`touch/repo.ts`, new) | `touch.repo.find_repo` answered as `{top, gitdir, id}`; `relpath` of the `Repo` that object names | Python is the reference: touch/repo.ts (G7) ports touch/repo.py | `--suite skill-miner` (`repo_key`, the session pieces' paths) |
| `TouchLog` (`touch/log.ts`, new, `methods = ["read"]`) | `touch.log.TouchLog(home, repo_id).read()` | Python is the reference (G7) | `--suite skill-miner` (touch rows winning over tool inputs) |
| `isOsError` (`oserror.ts`, new module, `contract = "bool"`) | any OSError; a `_JsError` with a string `code` | Node: an fs failure always carries `code`; an OSError with no errno CPython names comes only from a hand-written test seam, and the hand-written modules caught every OSError | `j94_8.rs` probe (`EEXIST`, `EINVAL` caught as OS errors, a thrown `Error` not); red as "a JS Error only" |
| `path.isAbsolute` (new) | `p[:1] == "/"` on POSIX; `win32.isAbsolute` ported on Windows | Node builtin (`ntpath.isabs('\\x')` changed in CPython 3.13, so not used) | `j94_8.rs` probe (eight texts; red as `ntpath`'s drive and backslash answers); Windows unmeasured |
| `fs.symlinkSync` (new) | `os.symlink(target, path, target_is_directory=type == 'dir')`; Windows `ERROR_PRIVILEGE_NOT_HELD` (1314) raised as EPERM, libuv's mapping | Node builtin | `j94_8.rs` probe (a link made, EEXIST over it); `--suite skill-promote` (the copy fallback) |
| `fs.readlinkSync` (new) | `os.readlink` of the encoded path, decoded UTF-8 with U+FFFD (the `readdirSync` decode) | Node builtin | `j94_8.rs` probe (a link, a dangling link with `é`, EINVAL on a directory; red under the filesystem decode) |
| `Buffer.from(buffer)` (widened) | `bytes(buffer)` | Node: a copy of the bytes | `j94_8.rs` probe (`equals` after the copy) |
| `fs.writeFileSync(path, buffer)` (widened) | the bytes written with the `'utf8'` form's flags and mode | Node builtin | `j94_8.rs` probe (a buffer written and read back) |
| `fs.rmSync(p, {recursive: true, force: true})` (CORRECTED) | `_remove_all` ported from libc++'s `remove_all_impl`: open as a directory with `O_NOFOLLOW` (a file or link unlinked, the link itself), every entry removed in directory order with a failure among them NOT stopping the walk, then the directory; the walk's last failure (ENOTEMPTY when an entry stayed) raised. Windows (`os.name == "nt"`): J94-4's `lstat` walk, the first failure ending it, except that a name-surrogate reparse point (`_nt_link`: `S_IFLNK`, or `FILE_ATTRIBUTE_REPARSE_POINT` with the name-surrogate bit `0x20000000` in `st_reparse_tag`; a directory junction is one, which `lstat` reports as `S_IFDIR`) is removed as the link itself and never entered: `os.rmdir` when `FILE_ATTRIBUTE_DIRECTORY` is set (a junction, a directory symlink), else `os.unlink` (J94-OF, owner ruling 2026-12-04; before it the walk entered a junction and removed its TARGET's entries) | Node v26's `binding.rmSync` calls `std::filesystem::remove_all`; libc++'s `posix_readdir` clears the error code at every entry, so a failed entry does not stop it. J94-4's port stopped at the first failure: over a skill with a read-only `references/` the generated Python left `SKILL.md` where Node (and the hand-written `rmtree(ignore_errors=True)`) removed it | `j94_8.rs` probe (a read-only and an unreadable subdirectory: what is left, ENOTEMPTY) against Node; eight shapes probed against Node by hand (equal); red as J94-4's stop-at-first-failure; `--suite skill-install` `remove-dir/a-read-only-skill`. Windows: UNMEASURED (no Windows run; read from CPython's `os.lstat` and `shutil._rmtree_islink` and MSVC's `remove_all`, which removes a symlink or junction as the link) until CI runs `runtime-py/tests/test_ts2py_rm_sync_windows.py::test_remove_all_a_real_junction_keeps_its_target` (skipped unless `os.name == "nt"`, `_winapi.CreateJunction`); on every OS the same file drives the branch with junction-shaped faked `lstat` results (red on J94-4's walk: the target's entries listed and removed) |

**Rebound (J90-P7).** `skillpromote.ts`'s `rewrite_dir_atomic` (`[[rebound]]`): the shim routes
the copy refresh's rewrite through its own `rewrite_dir_atomic`, which `test_skillpromote.py`
patches to fail the swap; read at call time under mypyc too.

**J94-2 items 16-25, flipped.** Each probed on both runtimes directly before the flip: every one
a real divergence of the hand-written Python (no harness artifact: `link_path` and `iso` take
their argument as given on both sides, `remove_dir` and `repo_key` a path with no `..`), and
the generated Python now answers Node's, which is the owner's ruling (2026-11-29, Python as
Node): `link-path/*` (16-21), `remove-dir/a-symlinked-skill` (22), `iso/before-year-1` and
`iso/year-10000` (23, 24), `case/repo-key-of-a-case-variant-root` (25). Each pin is `{nd}`. Item
15 (`own-roots/cwd-with-dot-dot`) is `skillreport`'s (`until: J94-9`), not flipped here.

**Moved toward Node (not ruled; the J94-8 report lists it).** The proposals file's path
(`proposals_path`, `write_proposals`, `read_proposals`, the miner cache's `for_home`) is
`path.join`'s: a home spelled with `..` or a leading `//` is collapsed where `pathlib` kept it,
so a home spelled `<link>/../h` writes under the lexical `h`, not under the link target's
parent (J94-7's drafts-log move). The `skills:` status line counts a skill whose `promoted` is `0`
as promoted, as Node's `!== null && !== false` does; the hand-written `not in (None, False)` left it
out (`0 == False` in Python). Pinned equal in `--suite skill-miner` (`paths/*`, four specs). Moved
on the Python API only (shapes Node's types exclude, not pinned): a non-mapping `state` / `doc`
(a list, a scalar) handed to `live_auto` / `draft_candidate` and the like is read as Node reads it
(no `TypeError` / `AttributeError`).

Moved: `_generated/skillinstallcore.py`, `skillminecore.py`, `skillpromote.py` (new),
`_generated/skillfile.py` (the `undoDir` export), `_generated/_ts2py_runtime.py` (`_js_delete`)
and `_generated/_ts2py_adapters.py` (the rows above, the widened rows and the corrected
`rmSync`). Every other generated module recompiles byte for byte.

## J94-9 (#316 G6: `skillreport.ts` and `skillproposecore.ts`, the G1-G6 call)

The skill audit's report (`skillreport.ts`) and the synchronous half of `skill_propose` are
compiled in the G1-G6 call (they import `skillaudit`, `skillhost`, `skillfile`, the installer,
miner and promotion cores). `skillpropose.ts` was split statement for statement as J94-7 / J94-8
split theirs (Node's answers unchanged: `npm test`, the ten `skill*` suites):
`skillproposecore.ts` (new) holds every name but the four that await a drafter, `render`,
`approveProposal`, `approveTune` and `approveSplit`; `skillpropose.ts` re-exports the core
(`export *`) and keeps those four, NOT compiled. The Python shim keeps the same four
hand-written (Python's drafter is synchronous), with the readers only they use (`_int`, `_num`,
`_strs`, `_arg`, `_records`, `_pending`, `_skills`, `_waiting`, `_tuning`, `_tune_kinds`,
`_state`); every other private step it calls is the generated one.

No emitter or runtime rule. TS rewrites (Node unchanged): namespace imports of `node:fs` and
`node:path` (skillreport's were default imports), `Object.hasOwn` for
`Object.prototype.hasOwnProperty.call`, `Number.isSafeInteger(v)` spelled `Number.isInteger(v)`
within `+-MAX_SAFE_INTEGER`, keys read through a binding (`unreadable`, `count`, `with`, `names`,
`events`, `at`), two closures hoisted out of loops (`linkedFrom`, `retireHalf`), a `forEach`
with a destructured parameter written as an index loop, three catch bindings renamed `err` (they
shadowed a local `e`), and the core's imports from the compiled cores (`skilldraftcore`,
`skillinstallcore`, `skillminecore`, `oserror`).

### Adapters (J94-9)

| Import | Python | Faithful because | Measured |
|---|---|---|---|
| `skillreportDeps` (`skillreportdeps.ts`, new module: moved out of skillreport.ts unchanged, `methods = ["selectAdapter"]`) | the shim's `bantamkit.skillreport._select_seam(home)`: the generated skillhost `selectAdapter`, or, when a test replaced the shim's `select_adapter`, that function, any exception it raises thrown as a JS `Error` | Node: a test seam (one object a test swaps a method on), as `retentionFs`; Node's `catch {}` takes any throw, the hand-written module caught `Exception` | `--suite skill-host` (`record`, `status`, `daily`); `test_run_live_never_raises`; the adapter member audit (`_SkillreportDeps`) |

**J94-2 item 15, flipped.** `own-roots/cwd-with-dot-dot`, probed on both runtimes with the same
raw `<p>/proj/x/..` cwd (x missing) directly before the flip: Node lists
`<p>/proj/.bantamkit/skills` (`path.join` collapses the `..` first), the hand-written Python did
not (`os.path.isdir` through the missing `x`), so a real divergence; the generated Python now
answers Node's, the owner's ruling (2026-11-29, paths: Python as Node). The harness handed the
Node side a joined cwd (`at`) and the Python side the raw one; it now hands both the raw
spelling (`raw`). The pin is `{nd}`; no pin with an `until` remains.

**Moved toward Node (not ruled; the J94-9 report lists it).** The audit record's path
(`state_path`, so `daily`, `read_state`, `status_line`, `session_line`) and the hand-off file's
(`handoff_path`) are `path.join`'s: a home spelled with `..` or a leading `//` is collapsed where
`pathlib` kept it, so a daily run under a home spelled `<link>/../h` writes under the lexical `h`
(J94-7's drafts-log and J94-8's proposals-file move). Pinned equal in `--suite skill-host`
(`paths/*`, five specs, each red with the hand-written modules back). Moved on the Python API
only (shapes Node's types exclude, not pinned): `surface_key` of a finding whose `kind` or
`detail` is a whole float prints it as JS does (`1`, not `1.0`); a record read from the file is
unaffected (`JSON.parse` and the hand-written `_js_float` both read `1.0` as `1`).

**Retention.** `storage/retention.py`'s `child_main` calls the generated `skillreport.daily`
through the shim's name (see "The child's async half stays in Node" above).

Moved: `_generated/skillreport.py`, `_generated/skillproposecore.py` (new) and
`_generated/_ts2py_adapters.py` (the row above). Every other generated module recompiles byte
for byte.

## J94-6P (#316 G6: the `[skill]` layer's speed, without a changed answer)

J94-6 measured the generated layer slower than the hand-written one on three rows (`fire` 7.92x
pure / 1.61x compiled, the shim's `offer` 40.7x / 34.8x, `keywords_of` 1.54x / 1.29x). Measured
again at e3dac8a2 (`cause.py`, a 30-skill bed, 25 tokens): the shim's `fire` 1,854 µs, of which
the generated `fire` body 1,847 and the input conversion 9; the shim's `offer` 40 µs, of which
`_fact_out` of the 30 offered facts 26 and the core `offer` 6; `keywords_of` 0.62 µs, of which
`_js_m_split` 0.25 (`str.split` alone 0.12) and one `py_strip` call per part. Each was fixed where
it lives:

- **`fire`, a TypeScript respelling** (one module; Node's answers unchanged). Every window of every
  phrase ran a `_js_m_every` lambda (a closure per window) under `_js_le` / `_js_add` / `_js_num`
  loop arithmetic. A lowering of that loop could not reach the hand-written body, whose window
  test is one slice compare in C, so `fire` now looks for a phrase only where its first token
  stands: `startsOf(tokens)` maps each token to its positions once per call (a `Map`, which groups
  keys by SameValueZero, so every `===`-equal pair is under one key), and `occurs` tries those
  starts in order, testing every token of the run with `===` (NaN never matches itself), ends at
  the first start whose run would pass the end, and answers true for an empty phrase (`every` of
  nothing); a phrase that could not displace the best one (shorter, or as long under a name not
  before it) is not looked for, every test being pure. On Node, 300,000 seeded offers and token
  lists (NaN, `-0`, `undefined`, `null`, `true`, empty phrases, lone surrogates and astral tokens
  among them) answer as the old loop (0 differ, 191,036 firing), and the generated Python answers
  Node's over the same corpus (0 differ). The shape recurs once (`skillminecore.ts`'s `within`,
  J94-8P's to judge); it is no emitter rule, since the win is the algorithm, not the lowering.
- **`offer`, in the shim.** The shim converted every offered fact with `_fact_out` on every call;
  the hand-written layer answered the `Fact`s its walk had built. The shim now keeps the last walk
  (the generated `candidates`' own `offered` list, by identity) with its `Fact`s and phrases: the
  ones its own `candidates` returned, or, after a walk it did not convert (`pool`, `lookup`, the
  generated component's), that walk's converted once on the first `offer`. Each call answers a new
  list and a new dict; the `Fact`s are `candidates`' own, as in the hand-written layer.
- **`keywords_of`, the runtime and the shim.** `_js_m_split` now tests two exact `str`s and a
  non-empty ASCII separator first, with J94-4P's surrogate test inlined (`str.split` when the
  receiver encodes as UTF-8), before the regex and `isinstance` steps, which every other argument
  still takes as before; the shim answers the generated list without a copy (the generated
  function builds a fresh one on every call). The rest is one `py_strip` adapter call per part
  where the hand-written body called `str.strip` (an adapter row many modules share, not changed).

| # | Rule | Pinned by |
|---|---|---|
| (none) | no emitter rule. Runtime: `_js_m_split`'s fast path above | `tests/j94_4p.rs` `j94_4p_fast_forms_answer_as_the_general_path` (53,221 seeded checks against the UTF-16 units split; red, 106 bad, with the surrogate test dropped from the fast path) |

Measured against the hand-written layer at eb110afb (interleaved, best of 7, one load; 30 skills,
the generated pure and compiled with mypyc): `fire` 0.55x pure / 0.25x compiled (from 11.1x /
1.76x), `fire` with no phrase present 0.27x / 0.11x (from 12.2x / 1.91x), `offer` 0.25x / 0.25x
(from 42.3x / 35.8x; the first `offer` after a walk the shim did not convert still pays one
`_fact_out` per fact), `keywords_of` 1.35x / 1.20x (from 1.57x / 1.39x: 0.17 µs per `SKILL.md`
read, the `py_strip` calls above); the 30-skill rows 0.94x-1.13x pure and 0.72x-1.10x compiled.

Pinned: three new `fire/*` specs in `skill_j94.mjs` (a run ending the prompt, a first token seen
twice with the run at the second, a later root's skill winning a tie by name), the mirrored
`fire answers as the window loop it replaced on the edges a skill file cannot hold` tests (Node
and pytest: NaN, an empty phrase, `-0`), and `test_offer_answers_the_last_walks_own_facts`. Each
part goes red under a mutant: the end test `>=`, only the first start tried, a tie never taken by
name, one start per token (`--suite skill-layer`); the first token not tested, an empty phrase not
occurring (the mirrored tests); the offer ignoring a later walk, or answering its held list or
dict (`--suite skill-layer` and pytest).

Moved: `_generated/skills.py` (the respelling) and `_generated/_ts2py_runtime.py` (`_js_m_split`).
Every other generated module recompiles byte for byte.

## J94-7P rules (#316 G6: the skill drafter's speed, without a changed answer)

J94-7 measured the generated `skilldraftcore` slower than the hand-written `skilldraft` on three
rows (`unfence` 12x, bundle + prompt + sha 2.9x pure / 2.6x compiled, `improve_prompt` 1.9x /
1.8x). Measured again at 3e164ecb (cProfile, then the timing script): `unfence` spent 0.65 s of
0.68 s in `re.Pattern.sub` under `_js_m_replace`, the edge pattern `^[ \t\r\n]+|[ \t\r\n]+$` run
over the whole answer twice (the second time because the binding was not proven a string); the
bundle path ran `clean`'s lone-surrogate `re.sub` through `_js_dispatch` / `_js_m_replace` per
string (216 a bundle), the `[...s]` list per evidence prompt (`cpCut`, 3.9 µs a call against
0.06 for `s[:500]`) and `dump_json(from_js(b))`'s tagged lift. Each was fixed where it lives:

- **`unfence`, the emitter (G6-16, G6-17).** The edge pattern is now `str.strip`, and the binding
  it initialises a proven `str` (so `endsWith`, `slice` and `length` are its own).
- **`clean`, a TypeScript respelling.** It was factfile's `wellFormed` statement for statement
  (the same lone-surrogate pattern, U+FFFD): `skilldraftcore.ts` calls `wellFormed` itself, whose
  adapter row answers a `str` with no surrogate as it is. The row's test is now written inline (the
  strict UTF-8 encode, one call fewer per string; `j94_4p.rs` pins the row against the compiled
  function).
- **`cpCut`, a new adapter row** (`pysem.ts` `pyCut`, Python's `s[:n]`; below).
- **`bundleJson`, the adapter J94-4P made for it**: `dumpJsonJs(b, o)`, which is
  `dumpJson(fromJs(b), o)` (Node unchanged; `j94_4p.rs` holds the Python equal over 20,006 values
  with this option set).
- **`bundle` and `signals`, a TypeScript respelling**: each field read once into a local the
  `typeof` test narrows (the same values for a record of data properties, which every caller
  passes), and `.map(clean)` an arrow, so the map is a comprehension.

| # | Rule | Pinned by |
|---|---|---|
| G6-16 | `s.replace(/^[C]+\|[C]+$/g, '')` of a proven `str`, the same class `C` on both sides (G6-5's: ASCII characters listed one by one) and the `g` flag, is `s.strip(C)`: the first branch takes the leading run, the second the trailing run (the leftmost position whose rest is all `C`), a string all of `C` is taken whole by the first, and without the `m` flag neither anchor matches inside. The pattern of a G6-5 or G6-16 form may be a module `const` bound to the literal (not exported, the name not shadowed: ts2py refuses a local shadowing a module name), read as the literal (`replace` sets `lastIndex` to 0 for a `g` pattern and ignores it otherwise). Two classes, a one-sided `g`, the alternation without `g` (one match), an exported pattern, another replacement or an unproven receiver keep the general path. Taken by `skilldraftcore.ts` (`unfence`), and by `skillinstallcore.ts` (`stripSpaceTab`), `skillminecore.ts` (`messageAt`) and `skillreport.ts` (`stripWs`), which spell `/^[ \t]+\|[ \t]+$/g` | `tests/j94_7p.rs` (the probe against Node v26.13.0 pure and, with `TS2PY_MYPYC`, compiled: every ASCII control, NBSP, U+2028/U+2029, lone surrogates, astral text; 80,000 seeded checks against `_js_m_replace`; the written forms and the six kept general) |
| G6-17 | A method name a compiled class also declares (`replace` here) is dispatched (`_js_dispatch`); when the receiver or an argument is still optimistic in a type-fact round, the dispatched answer is optimistic too, as the builtin call's below it already was. Before, the first round (where a module `const` read is optimistic) pinned "nothing proven" on the binding the call initialised, and facts only shrink, so `unfence`'s `text` stayed unproven in a multi-module compile (where `Box`-like classes declare `replace`) and was proven alone | `tests/j94_7p.rs` (`bound`: `text` proven; red with the old dispatch, the written-form test failing); moved `_generated/skillfile.py` (two `_js_m_test` of a now-proven `node` are `_JS_RE_n.search(_js_code_units(node))`, J87's own form) |

### Adapters (J94-7P)

| Import | Python | Faithful because | Measured |
|---|---|---|---|
| `pyCut` (new, `pysem.ts`) | `s[:n]` for a `str` and an `int` `n` >= 0; anything else TypeError | Python is the reference (the hand-written `bundle` cut with `[:500]`); `pysem.ts` ports it as `[...s].slice(0, n).join('')`, a spread keeping a lone surrogate whole, the string itself when it has no more | `--suite skill-draft` (exactly 500 code points, 501, astral past the cut); the mirrored `the bundle and unfence answer as before on the J94-7P edges` tests (a lone surrogate and a pair at the cut); the J94-7P corpus (20,000 calls against Node) |
| `wellFormed` (changed) | the surrogate-free test inline (`text.encode("utf-8")`), else the compiled function | the same test as `_js_lacks_surrogate`, one call fewer | `tools/ts2py-bantamkit/tests/j94_4p.rs` (20,003 values against the compiled function) |

Measured against the hand-written module at 2859b509 (interleaved, best of 7, one load, the
J94-7 inputs; pure / compiled with mypyc, the generated at 3e164ecb in brackets): `unfence` 0.28x /
0.27x (12.3x / 12.3x), bundle + prompt + sha 0.95x / 0.85x (2.92x / 2.56x), `bundle_json` 1.13x /
1.12x (1.78x / 1.70x; both indent the JSON with CPython's pure-Python encoder, the rest is the
lift), `improve_prompt` 1.11x / 1.09x (1.82x / 1.73x), the gate 0.99x / 0.86x (flat). Pinned: the ten `skill*`
suites, `tests/j94_7p.rs`, the mirrored edge tests (Node and pytest), the J94-7 three-way sweep
(seeds 13 and 29, 10,000 calls each, 0 differences generated vs Node), and a corpus of 20,000
`unfence` / `bundle` / `bundleJson` / `promptSha256` calls against Node (lone surrogates, astral
characters, every ASCII control, U+2028/U+2029, nested fences, prompts at the cut; 0 differences).

Moved: `_generated/skilldraftcore.py` (the respellings, G6-16, G6-17), `_generated/skillfile.py`
(G6-17), `_generated/skillinstallcore.py`, `_generated/skillminecore.py` and
`_generated/skillreport.py` (G6-16), and `_generated/_ts2py_adapters.py` (`pyCut`, `wellFormed`).
Every other generated module recompiles byte for byte.

## J94-8P rules (#316 G6: the installer's, the miner's and the promotion's speed, without a changed answer)

J94-8 measured the generated `skillinstallcore` / `skillminecore` / `skillpromote` slower than the
hand-written modules on most rows (pure at e3e5c2aa: `similarity` 11.9x, `commit_subject` 6.2x,
`clean_prompt` 6.2x, `evidence_markdown` 6.0x, `append_to_section` 4.4x, `mine` 2.3x,
`pitfall_line` 2.0x, `proposals_bytes` 2.0x, `session_pieces` 1.8x, `is_correction` 1.4x).
Measured again (cProfile, then the timing script), each cause was fixed where it lives. No emitter
rule is new; four runtime helpers answer a common case first, the rest are TypeScript respellings
(Node's answers unchanged), adapter rows reused, and one shim cache.

**Runtime (no emitter rule).** Each a first test inside the helper, answering what its general path
answers for the same arguments:

- `_js_mul`: two ints in the exact range with a zero factor: `-0.0` when the other is negative,
  else `0` (the general path's `_js_double_out(float(l) * float(r))`); `similarity`'s and the
  trigger filter's products of counts.
- `_js_div`: two ints in the exact range, the divisor positive and dividing the dividend: `l // r`
  (IEEE division of two exact doubles is exact when the quotient is an integer).
- `_js_abs`: a float, or an int in the exact range: `abs(value)`.
- `_js_m_slice`: a plain `list` with an int start and an int or absent end: the list slice, which
  clamps an int bound as `_js_slice_bound` does and answers a new list.

**TypeScript respellings (Node's answers unchanged).**

- `cutTags` (`skillminecore.ts`): the text between a `<` and the first `>` after it is looked up in
  a `Set` of `CUT_TAGS` (no tag holds `>`), instead of `startsWith` per tag per `<`; the `>` is kept
  while still ahead.
- `heredocAt`: one anchored pattern (`HEREDOC`) for the hand-written left-to-right scan; its doc
  comment carries why the two accept the same strings (no alternative can backtrack into another).
- `clusterTriggers`: the order's last key is `cmpCodepoint` of the keys (tokens joined by U+0000,
  which no token holds and which sorts below every unit, so the keys' code-point order is the
  tuples'), so the sort is `_js_sort_lex` (J90-P2); `cmpSeq` is gone. The filter's two right-hand
  products are computed once.
- `cutCp`, `clean`, `cut` (both modules): `pyCut` and factfile's `wellFormed` (J94-7P's adapter
  rows), as `skilldraftcore.ts` does; the installer's `clean` keeps its `typeof` guard so a value the
  types exclude still raises Node's `s.replace is not a function`.
- `proposalsBytes`: `dumpJsonJs(doc, o)` (J94-4P), which is `dumpJson(fromJs(doc), o)`.
- `evidenceMarkdown`: each field read once into a local the `typeof` test narrows; `.map(clean)` an
  arrow (a comprehension).
- `appendToSection`: one pass over `body.split('\n')` (each line a proven `str`; `ls`, spliced,
  would no longer prove it) finds the heading, the section's end and its non-blank lines; a line
  not starting `#` skips the `HEADING` test.

**Shim.** `skillmine.similarity` keeps each frozen `Signature`'s JS form in a `WeakKeyDictionary`
(`_sig_js`); a `Signature` subclass or one holding anything but three `frozenset`s is converted
afresh on every call, as before.

`within` (`skillminecore.ts`) was judged and left: it runs only on the `TRIGGERS_TOP` kept phrases
and is absent from every profile, so J94-6P's starts-map respelling would buy nothing measurable.

Pinned: `tests/j94_8p.rs` (the four fast paths against the same runtime with them taken out, 97,596
checks, answer, type and sign of zero, raise and message; red under seven mutants), the mirrored
`J94-8P respellings ... answer as before on their edges` tests (Node and pytest, the answers Node
gave at e3e5c2aa), `test_similarity_reads_each_signature_as_it_is_now`, the ten `skill*` suites
and J94-8's four seeded sweeps (6,100 calls; 0 differences generated vs Node, and each side equal
to what J94-8 recorded).

Measured against the hand-written modules at 25d33861 (pure) and their mypyc build at 6027f2c5
(interleaved, best of 7, one process per tree, J94-8's bench rows, seed 7; e3e5c2aa in brackets),
work / hand pure, then compiled:

| Row | Pure | Compiled | Left over (cProfile) |
|---|---|---|---|
| `mine` (150 pieces) | 1.56x (2.31x) | 1.22x (1.64x) | the shared `skilllabel` tokenizer is the same cost in both; the rest is phrase building through `_js_list_join` / `_js_mul` / `_js_is_double` |
| `proposals_bytes` | 1.58x (1.90x) | 1.46x (1.74x) | `dumpJsonJs`'s lift, about 2.7 µs of a 4-key document; the indenting encoder is CPython's in both |
| `similarity` (40x40) | 6.37x (11.6x) | 2.16x (5.61x) | the generated body: per-element membership over `_JsSet`s and JS-number arithmetic, where the hand-written one was C set operations on `frozenset`s |
| `commit_subject` | 3.45x (5.96x) | 1.66x (2.86x) | the shell-word scan's helpers (`shellWord`, `blankAt`, `optionValue`), each a few calls per word |
| `clean_prompt` | 1.25x (6.21x) | 0.55x (2.72x) | |
| `is_correction` | 1.19x (1.26x) | 1.06x (1.05x) | |
| `session_pieces` (cold) | 1.37x (1.72x) | 1.09x (1.40x) | `_js_get` dispatch on the parsed records; `parseNow` is equal |
| `evidence_markdown` (20) | 1.39x (6.13x) | 0.82x (4.88x) | |
| `append_to_section` | 1.74x (4.35x) | 1.31x (2.29x) | the second split for `ls` and the `EDGE` replace per line through `_js_m_replace` |
| `pitfall_line` | 0.90x (2.00x) | 0.87x (1.97x) | |
| `link_path` | 0.48x (0.47x) | 0.49x (0.49x) | |

Every tree answered the bench's digest `64ac3008efee`.

Moved: `_generated/_ts2py_runtime.py` (the four fast paths), `_generated/skillinstallcore.py` and
`_generated/skillminecore.py` (the respellings). Every other generated module recompiles byte for
byte.

## J94-9P rules (#316 G6: the skill audit report's speed, without a changed answer)

J94-9 measured the generated `skillreport` slower than the hand-written module (pure at 6a773656,
interleaved, best of 7: `render_report` 5.10x, `session_line` 1.64x, `status_line` 1.47x; compiled
`render_report` 2.04x). Measured again (cProfile, then piece timings), each cause was fixed where it
lives: one emitter rule (G6-18), two runtime fast paths, and TypeScript respellings (Node's answers
unchanged). No adapter row is new.

| # | Rule | Pinned by |
|---|---|---|
| G6-18 | A template literal of five parts or more (literal pieces and substitutions counted alike) whose every junction is safe (no `_js_cat`: J86's lead-meets-trail test) is one `"".join((p1, ..., pn))` of its parts in order, each part what the `+` chain would have used (a literal, a proven `str` at its own precedence, else `_js_str(x)`). Every part is an exact `str`, so the join is the chain's string, and the parts are evaluated left to right as the chain evaluates them; the join builds the result once, where CPython and mypyc copy each `+` intermediate (measured: from five parts the join is faster, pure and compiled). Four parts or fewer keep the `+` chain; a template with any unsafe junction keeps the chain with its `_js_cat`. Taken by 26 generated modules (every template of five parts or more) | `tests/j94_9p.rs` (the probe against Node v26.13.0 pure and, with `TS2PY_MYPYC`, compiled: lone surrogates on either side of every junction, `-0`, `NaN`, `1e21`, arrays and objects through `_js_str`; the written forms, the three-part chain, the `_js_cat` chain and a surrogate literal kept out of the join) |

**Runtime (no emitter rule).** Each a first test inside the helper, answering what its general path
answers for the same argument:

- `_js_neg`: a nonzero `int` (not a `bool`) in `[-2**53, 2**53]` is `-value` (its own ToNumeric and
  `_js_num`; the negation is exact). Zero keeps the general path (`-0.0`). `_is_int`'s
  `_js_neg(9007199254740991)` (the bound `-Number.MAX_SAFE_INTEGER`) cost about 250 ns per call.
- `_js_every_string`: a list of fewer than eight items is walked; every item a `str` answers True
  (the set test's answer), any other item leaves the answer to the paths below.

**TypeScript respellings (Node's answers unchanged; V8's TypeError sentences kept).**

- `renderReport`, `statusLine`: the severity counts are three locals, not a `Map` (a `Map` key is
  SameValueZero, `===` for a string, and only `high`, `medium`, `low` are read back); each
  `severity` read once; the loop keeps `for (const f of record.findings)`, so a non-iterable
  `findings` throws `record.findings is not iterable` as before.
- `renderReport`'s finding line: `skills`, `severity`, `kind`, `detail` each read once in the
  template's order; a `str` is its own `${x}`; `generated` is a `Set` when it is an array
  (`includes` and `Set.has` both SameValueZero), else `includes` as before. A `skills` that is no
  array takes the old `f.skills.map(...)` spelling, so it throws `f.skills.map is not a function`.
- `renderReport`'s `generated` and `layer` lines: an array is joined as `[...xs].join(', ')` (the
  same elements; the compiler proves the copy a list); anything else keeps `xs.join(', ')`, so a
  string throws `generated.join is not a function` / `layer.join is not a function`.
- `readState`: `findings.every(isRecord)` is `allRecords(findings)`, one loop (no array
  `readState` sees has a hole: it is `JSON.parse`'s).
- `surfaceKey`: `skills` read once and joined as a copy; `kind` and `detail` in the template's
  order, a `str` its own `String(x)`.
- `surfaceable`: for an array, the filter is one loop reading `wellFormed`'s fields in its order,
  `kind` once; for anything else, `record.findings.filter(...)` as spelled before (its TypeError).

Judged and left: the per-read `_js_get` (about 40 ns pure against 6 ns for `d[k]`) bounds the pure
`render_report`. An emitter rule reading a proven-`dict` field inline was measured (the loop 30 to
about 23.5 µs pure against the hand-written 9.2 µs) and not taken: it would not reach the target and
J90-P6 declined the same expansion for wheel size. A typed local inside `_js_get` breaks the mypyc
build. A single-skill shortcut for `who` (no `_js_list_join` of one name) measured no gain compiled
(19.5 against 19.5 µs) and was dropped.

Pinned: `tests/j94_9p.rs` (G6-18 as above; the two fast paths against the same runtime with them
taken out, 26,585 checks, answer, type and sign of zero, raise and message; red under five mutants),
the mirrored `J94-9P respellings answer as before on their edges` tests (Node and pytest, reading
`tools/conformance/fixtures/skillreport-edges.json`: the records and what Node answered at
6a773656, and the eight TypeError sentences Node threw), and the ten `skill*` suites.

Measured against the hand-written module at 98c1acb2 (pure) and its mypyc build at 74e84872
(interleaved, best of 7, one process per tree, J94-9's bench rows; every tree answered the digest
`78a869743d98`), before (6a773656) and after, generated / hand, pure then compiled:

| Row | Pure before | Pure after | Compiled before | Compiled after | Left over (cProfile) |
|---|---|---|---|---|---|
| `render_report` (60 skills) | 5.15x | 3.04x | 2.00x | 1.25x | pure: `_js_get` per field read (about 40 ns against 6 ns), the `_JsSet` membership expression per name, `_js_list_join`'s surrogate check of the report |
| `status_line` | 1.48x | 1.13x | 1.01x | 0.94x | `JSON.parse` of the record is equal |
| `session_line` | 1.63x | 1.25x | 1.03x | 0.88x | |
| `skillpropose.render_list` | 1.15x | 1.15x | 0.71x | 0.71x | |
| `skillpropose.session_line` | 1.03x | 1.04x | 0.92x | 0.93x | |
| `run_live` | 1.00x | 1.00x | 0.99x | 0.98x | |
| `daily` | 1.00x | 0.99x | 0.99x | 0.98x | |

The pure `render_report` stays above 1.3x (see *Judged and left*).

Moved: every generated module holding a template of five parts or more (G6-18):
`_generated/component.py`, `_generated/dream.py`, `_generated/factfile.py`, `_generated/hotindex.py`, `_generated/jobbudget.py`, `_generated/layers.py`, `_generated/logsegment.py`, `_generated/native.py`, `_generated/pricing.py`, `_generated/pyyaml.py`, `_generated/queries.py`, `_generated/shiftwork.py`, `_generated/shiftworkcore.py`, `_generated/skillaudit.py`, `_generated/skilldraftcore.py`, `_generated/skillfile.py`, `_generated/skillinstallcore.py`, `_generated/skillminecore.py`, `_generated/skillpromote.py`, `_generated/skillproposecore.py`, `_generated/skillreport.py`, `_generated/skills.py`, `_generated/store.py`, `_generated/tiers.py`, `_generated/usage.py`, `_generated/workplan.py`; `_generated/_ts2py_runtime.py` (the two fast paths); `_generated/skillreport.py` also
for the respellings. Every other generated module recompiles byte for byte.

## G6 in one list (J94-D)

Every rule G6 added, by number, with the section that holds its text and pins. The numbers run in
the order the rules landed (J94-8's G6-14 and G6-15 before J94-7P's G6-16 and G6-17); none is
reused or skipped. `docs/porting.md`, *G6 as it stands*, has the adapter rows in one table.

| # | In short | Section |
|---|---|---|
| G6-1 | a call through a module `const` table of module functions reads the key when it runs | J94-4 rules |
| G6-2 | `new Date(ms).getUTCMilliseconds()` | J94-4 rules |
| G6-3 | `s.split(sep)` of a proven `str` is a fresh list of `str`s | J94-4P rules |
| G6-4 | `s.split(sep).length` counts the separator | J94-4P rules |
| G6-5 | a one-sided `replace(/^[C]+/, '')` / `(/[C]+$/, '')` is `lstrip` / `rstrip` | J94-4P rules |
| G6-6 | `t += r` of a proven `str` appends in place | J94-4P rules |
| G6-7 | `C[k]` of a module object literal by a proven `str` key | J94-4P rules |
| G6-8 | `n.toString(R)` of a proven index, radix 2, 8, 10 or 16 | J94-4P rules |
| G6-9 | `Object.keys(o).sort(cmp)` with a code-point comparator | J94-4P rules |
| G6-10 | `[...s].length` of a proven `str` | J94-4P rules |
| G6-11 | `ns.f.g(...)` through an adapter row named `f.g` (`realpathSync.native`) | J94-5 rules |
| G6-12 | `Object.hasOwn(o, k) ? o[k] : undefined` | J94-5P rules |
| G6-13 | `xs.slice(a, b)` of a proven list, and its `.join` | J94-5P rules |
| G6-14 | `delete o[k]` / `delete o.k` | J94-8 |
| G6-15 | `class C extends B`, `B` an Error class imported in the call | J94-8 |
| G6-16 | the two-sided `replace(/^[C]+\|[C]+$/g, '')` is `strip(C)` | J94-7P rules |
| G6-17 | a dispatched method's answer stays optimistic in a type-fact round | J94-7P rules |
| G6-18 | a template literal of five safe parts or more is one `"".join` | J94-9P rules |


## J95-2 (#316 G7: `statusline.ts`, the `--statusline` line, generated)

`statusline.ts` is compiled in the G1-G7 call (the G1-G6 call with `statusline.ts` appended) to
`_generated/statusline.py`; `bantamkit/statusline.py` is now the Python surface over it: the
constants (`OUTCOMES` and `_WIDE` frozensets, `ADVERSE` a tuple, `_TOOL` the generated pattern),
`Reading` the frozen dataclass it was (the generated plain object converted at the crossing),
`parse` a list of tuples, `read_tail` the bytes of a `Path` or string, `status_line` the generated
`statusLine` inside an `except Exception` (see below). The TypeScript was not changed.

The first compile counted **2 refusals**, no rule; both closed by an adapter row:

- `import { resolveEventLogPath } from './mcpreport.js'` (mcpreport is G9, hand-written): a row.
- `Buffer.allocUnsafe(length)`: a row.

| # | Rule | Pinned by |
|---|---|---|
| (none) | no emitter or runtime rule: the module compiles with the G1-G6 rules as they stand | F4 and `test_ts2py_fresh.py` (the bytes); `tools/ts2py-bantamkit/tests/j95_2.rs` (the tail read against Node, each piece red under a mutation); `--suite statusline` |

**The outer catch.** The generated `statusLine`'s `catch {}` catches what a compiled catch
catches (a JS error, an `OSError`, `_js_catch`); a Python exception of another class (an adapter's
`TypeError` refusal, a recursion limit) is a bug the generated code lets through. Node's bare
`catch` takes ANY throw and the hand-written `status_line` caught `Exception`, so the shim keeps
that `except Exception` around the generated call: `--statusline` still never prints a
traceback. `tests/test_statusline.py` replaces the generated `probe` (a `[[rebound]]` row, so it is
read at call time compiled too) with one raising a `RuntimeError` (the shim's catch) and with one
throwing a JS `Error` (the generated catch).

**`readTail`, measured (the prep's open question).** The generated tail read is Node's: it reads
the size `fstat` reported at the open and no more, with `pread` (`readSync` at a position), where
the hand-written one seeked to the end and read to EOF. Answers after generation (three-way
probe, scratch `j95-2/edge`; Node v26.13.0, the hand-written module at af1efcb8, the generated):
a regular file, a file of exactly 262,144 bytes, one longer with and without a newline in the
cut, a directory (`EISDIR` on the read: `event log unreadable`), a file the caller cannot read,
a dangling link (`no event log yet`), a link loop, a path under a file (`ENOTDIR`) and
`/dev/null`: the three agree. **Moved toward Node:** a FIFO with a writer, `event log
unreadable` (`seek` refused) → `event log empty` (the fstat size is 0); `/dev/zero`, which the
hand-written module read without end (2.4 GB resident after 3 s, killed, no line) →
`event log empty`; a log appended to while it is read: the appended bytes are no longer read
(not deterministic, not pinned). Neither device is a supported `BANTAMKIT_EVENT_LOG`.

**`columns()`** counts code points, as the TypeScript's `for...of`: an astral character and a
lone surrogate are one column each, the three state emoji two (pinned in `--suite statusline`,
`columns/astral and lone surrogates count one each (J95-2)`).

**Moved toward Node (never pinned before; the J95-2 report lists them; accepted by the owner as
Node on 2026-12-04, recorded by J95-D in `docs/porting.md`, *G7: the status line answers
accepted*, and migration row 76).** Lines of the
event log the hand-written `parse` read differently from Node, found by the three-way probe (the
seeded J95-1B sweeps, 3 × 3,000 and 6,000 calls, found none):
- a record line starting with a UTF-8 BOM: `TextDecoder` drops it and the record counts; the
  hand-written `bytes.decode` kept U+FEFF and `json.loads` refused the line;
- `NaN`, `Infinity`, `-Infinity` in a record: `JSON.parse` refuses the line; `json.loads` read it
  and the record counted;
- a line nested past CPython's recursion limit (100,000 `[`): dropped as unparseable; the
  hand-written `json.loads` raised `RecursionError` out of `parse`, so the whole line was
  `state unavailable`.
Pinned equal in `--suite statusline` (three `(J95-2)` specs, each red with the hand-written module
back: 6 cases). On the Python API only (a `Reading` built by hand; `parse` admits ASCII tools
only, so no log reaches it): `render` shortens a non-ASCII tool by UTF-16 units, as Node, where the
hand-written one counted code points.

### Adapters (J95-2, #316 G7: `statusline`)

| Import | Python | Faithful because | Measured |
|---|---|---|---|
| `Buffer.allocUnsafe` (global, new) | `bytearray(size)` | Node's contents are unspecified (pool memory); zero bytes are one of them, and the one caller keeps only the bytes `readSync` filled (`subarray(0, filled)`) | `tests/j95_2.rs` (Node's answer over five files, a directory and a missing path; a one-short buffer and a position-blind read red); `--suite statusline` |
| `resolveEventLogPath` (`mcpreport.ts`, G9, new) | `bantamkit.mcpreport.resolve_event_log_path(env, store=, start=)`, an undefined argument as None, its `Path` as `str(Path)`, None as null | Python is the reference: mcpreport.ts ports mcpreport.py, and `pyJoin` spells the path as `str(Path)`; the hand-written statusline called it the same way | `--suite statusline` (off, absent, default, literal, unreadable), `--suite mcp-report` |

One `[[rebound]]` row: `statusline.ts` `probe` (the test above).

Moved: `_generated/statusline.py` (new) and `_generated/_ts2py_adapters.py` (the two rows). Every
other generated module recompiles byte for byte.

## J95-3 (#316 G7: `touch/log.ts` and `touch/context.ts`, the touch log and the touch context, generated)

`touch/log.ts` and `touch/context.ts` are compiled in the G1-G7 call (after `statusline.ts`) to
`_generated/log.py` and `_generated/context.py`. `bantamkit/touch/log.py` and
`bantamkit/touch/context.py` are now the Python surface over them:

- `touch.log`: the constants as Python values (`TOUCH_OPS` a dict), `USE_HEADER` and `AGENT_ID`
  kept as compiled `re` patterns (`AGENT_ID.fullmatch(s)` answers as the generated `is_agent_id(s)`,
  which the shim now also exports), `TouchLog` with `path` a `pathlib.Path`, `skipped` read through
  and `_seg()` (touch/graph reads both) over the generated class, `use_names` pairs as tuples, and
  `touch_reducer` answering `n` as an `int` (the generated reducer answers a JS number: an
  integral `-0` read from a line is the float `-0.0` until the shim turns it back).
- `touch.context`: `TouchContext` the frozen dataclass it was, `context_weights` a dict of floats
  (the generated `Map` of JS numbers converted at the crossing; a `now` that is not a ledger stamp
  raises `usage._parse`'s ValueError before the call, as before), `via_pick` taking a Python `set`
  and answering a tuple. `VIA_ON` and `CONTEXT_WEAK_SHARE` stay module globals: the module's class
  forwards an assignment of either to the generated module (as `memory/retrieval.py` does for
  `W_CONTEXT`), whose functions read them at call time, so `monkeypatch.setattr(context,
  "VIA_ON", True)`, `tools/eval/recall/score_touch.py`'s `overrides` and the generated
  `component` (the recall's via path) all see the assignment.

The six G6 adapter rows that reached the hand-written modules are gone (`touchReducer`,
`isAgentId`, `TouchLog`, `viaEnabled`, `viaPick`, `viaLabel`): `retention`, `skillminecore` and
`component` import the generated modules directly (their import lines moved; `component`'s
`viaPick` answer is now a typed array, so `pick[0]` is indexed directly).

The first compile counted these refusals; each closed as said:

- `import fs from 'node:fs'` / `import path from 'node:path'` (default imports): respelled
  `import * as`, as `storage/logsegment.ts`.
- `rows.map(dumpsLine)`: respelled `rows.map((r) => dumpsLine(r))`.
- `Object.prototype.hasOwnProperty.call(o, k)` (twice): respelled `Object.hasOwn(o, k)` (G1-18).
- `Math.pow(0.5, age / USAGE_HALF_LIFE_DAYS)` (context): respelled `pyPow` (pysem.ts, the
  existing adapter; `Math.pow(0.5, y)` and CPython agreed on 30,000 of 30,000 doubles, J89-2).
- `FileSet`, `shortestSuffix` from `./refs.js` (touch/refs.ts is generated in J95-1C): two rows.
- `memory/dream.ts` `scan.tail`: with `TouchLog.tail` in the call, ts2py takes `x.tail` for the
  method (J86-R); respelled `scan[TAIL]`, a key held in a binding (J94-5's `labelOf`). `dream.py`
  moves by that line and its source hash; the same own-property read.
- `fs.writeFileSync(tmp, JSON.stringify(...))` (nextSeq) was not refused at compile time but at
  run time by the adapter (a string with no encoding is outside its subset): respelled with
  `'utf8'`, Node's default for a string.

| # | Rule | Pinned by |
|---|---|---|
| G7-1 | an arrow callback with a parameter spelled `_` (`rows.map((_, i) => i)`) catches the extra arguments in `*_js_extra`, not `*_`: `lambda _, i, *_:` repeats a parameter name and Python refuses the whole module at import. A callback without such a parameter keeps `*_`, so no committed module moved. The rule covers the two places ts2py appends `*_` after source parameters: an arrow callback and (J95-X) a class constructor, where `constructor(_: number, b: number)` was written `def __init__(self, _, b, *_)`, a `SyntaxError` when the module imports; it is now `def __init__(self, _, b, *_js_extra)`. A module function, a method and a nested function append nothing or `*_js_extra` already, so a `_` parameter there was never repeated | `tools/ts2py/tests/g7_1.rs` (`fixtures/g7_1_probe.ts` against what Node printed, the constructor pair included; the module written with `*_` back raises `SyntaxError: duplicate argument '_'`) |

**What the generated Python answers apart from the hand-written one** (found by the J95-3
three-way sweep; each pinned UNRULED in fcbe56e7, flipped to agreeing by this unit, red with the
hand-written module back; ruled by the owner 2026-12-04, Q17-Q19, Python as Node):
- (Q17) a bound's cut compares `ts` by code point (`cmpCodepoint`), where the hand-written
  `bound_body` went through `storage.logsegment._is_old`, generated since J88-2 and so UTF-16
  units; they part only when one `ts` holds a character above U+FFFF and the other one in
  U+E000-U+FFFF. v0.40.0's Python compared by code point, so against the release nothing moves;
- (Q18, Q19) `tail` keeps a row whose `seq` is an integral number the parser reads as a float
  (`1e20`, `-0`) and `current_seq` reads `{"seq":3.0}` as 3 and `{"seq":1e20}` as 1e20, where the
  hand-written `_int` refused a float. Against v0.40.0 (`json.loads`, so `-0` was the int 0):
  `-0` was already kept; the `1e20` row and the two counters move (migration row 65).
`tail` reads the size `fstat` reported (as J95-2's `readTail`), not to EOF.

### Adapters (J95-3, #316 G7: `touch/log`, `touch/context`)

| Import | Python | Faithful because | Measured |
|---|---|---|---|
| `FileSet` (`touch/refs.ts`, G7, not yet compiled; new) | `bantamkit.touch.refs.FileSet(files)`, held opaque | Python is the reference: refs.ts ports refs.py; the one caller (`viaLabel`) hands it to `shortestSuffix`, as the hand-written `via_label` built it | `--suite touch-context` (labels), `--suite touch-refs` |
| `shortestSuffix` (`touch/refs.ts`; new) | `bantamkit.touch.refs.shortest_suffix(path, fs)` over the held `FileSet` | as above | `--suite touch-context` (labels), `--suite touch-refs` |

Moved: `_generated/log.py` and `_generated/context.py` (new), `_ts2py_adapters.py` (six bodies
out, two in), `component.py`, `retention.py`, `skillminecore.py` (import lines; `component`'s
`pick` reads), `dream.py` (the `scan[TAIL]` read and its source hash). Every other generated
module recompiles byte for byte.

## J95-1C (#316 G7: `touch/refs.ts`, `replynative.ts` and `touch/summary.ts` generated)

`touch/refs.ts`, `replynative.ts` and `touch/summary.ts` are compiled in the G1-G7 call (after
`touch/context.ts`) to `_generated/refs.py`, `_generated/replynative.py` and
`_generated/summary.py`. `bantamkit/touch/refs.py`, `bantamkit/replynative.py` and
`bantamkit/touch/summary.py` are now the Python surface over them:

- `touch.refs`: `REF_RE` and `URL_RE` the generated compiled patterns, `FileSet` the generated
  class built from any iterable (its `files` the generated Set: `in`, `len` and `.has` work),
  `resolve_ref` answering a tuple, `fact_refs` taking any
  iterable of keywords.
- `replynative`: `Mode` and `Plan` the frozen dataclasses they were (converted at the crossing);
  `mode` replaces a lone surrogate in either variable by U+FFFD before the generated call, as
  Node's decoding of the same env bytes does (the `mode/non-UTF-8 REPLY_LANG` golden, S7);
  `status_line` keeps an `except Exception` around the generated call, as `statusline.py` does
  (J95-2): the generated `catch {}` lets a Python exception of another class through.
- `touch.summary`: the constants as ints, `previous_session` a tuple; `shift_ts` checks its `ts` with `usage._parse` first, so
  a bad stamp still raises that ValueError sentence.

The first compile counted these refusals; each closed as said:

- `touch/refs.ts` `text.replace(URL_RE, (m) => ...)` and `blanked.matchAll(REF_RE)`: a `replace`
  callback and `matchAll` are outside the subset. Respelled with `split` by the same source text
  with groups (`URL_SPLIT`, `REF_SPLIT`; a split by a regex with groups answers the text between
  the matches and each match's groups, scanning as `matchAll` does, and neither pattern matches
  the empty string). `REF_SPLIT`'s lookbehind sees the text before the scan position on both
  engines (`_js_split_regex` searches the whole subject from that position).
- `Object.prototype.hasOwnProperty.call(renames, k)`: respelled `Object.hasOwn` (G1-18, G6-12).
- `renames instanceof Map`: G7-2 below.
- `memory/dream.ts` `scan.matches`: with `FileSet.matches` in the call, ts2py takes `x.matches`
  for the method (J86-R); respelled `scan[MATCHES]`, a key held in a binding, as J95-3's
  `scan[TAIL]`. `dream.py` moves by that line and its source hash.
- `replynative.ts` `new RegExp(src, 'g')` (flags), the tag rule's backreference
  (`<(tag)...>[\s\S]*?</\1>`), `[\s\S]` inside a class, `.search` and `m.index`: the STRIP rules
  are regex literals now; the tag rule is a scan (`stripTags`: the next opening tag by
  `TAG_OPEN.exec`, its closing tag by `indexOf`, an unclosed tag blanking to the end, as `$`
  did); the code fence's `[\s\S]*?` is `[\u0000-\uffff]*?` (every UTF-16 unit, which is what
  `[\s\S]` matches without `u`); `m.index` is read as `m[INDEX]`.
- `replynative.ts` a local `mode` shadowing the module function `mode`: renamed `kind`.
- `touch/summary.ts` `(b & 0xc0) === 0x80` (`&` is outside the subset): respelled as the range
  `b >= 0x80 && b < 0xc0` (`isContinuation`), the same set of bytes.
- `touch/summary.ts` `edited`: not a refusal but a cost. `if (!out.includes(p)) out.push(p)` over
  every edit row scanned `out` per row, quadratic once generated (`summary.last_session_line`
  over a 4,297-row real log: 64.8 ms against the hand-written 16.1); respelled with a `Set` of the
  paths kept, the same SameValueZero test, first appearance kept.
  `touch/refs.ts` `extractRefs` and `factRefs` deduped the same way; respelled the same.

| # | Rule | Pinned by |
|---|---|---|
| G7-2 | `x instanceof Map`, the builtin (not a compiled class, a local or a scoped name), is `_js_instanceof(x, _JsMap)`: every Map the subset makes is a `_JsMap` and nothing else is one | `tools/ts2py/tests/g7_2.rs` (`fixtures/g7_2_probe.ts` against what Node printed: a Map, a plain object, a Set, an array, a string, `null`, and `resolveRef`'s Map-or-object read; the test written against `_JsSet` goes red) |
| G7-3 | (a check, no emitter change) a quantifier over a class in a regex without the `u` flag counts UTF-16 units, as JS: ts2py matches every regex over `_js_code_units`, so `'[^'\n]{2,}'` takes one astral character (two units). A `u` regex stays refused ("regex flags other than g") | `tools/ts2py/tests/g7_2.rs` (the same probe: eight subjects through `'[^'\n]{2,}'`, the code-point respelling and `^[^x]$`; the runtime's `_js_code_units` made the identity goes red; a `u` literal is refused) |

**The owner rulings this unit lands** (2026-12-04; J95-1B's sweep pinned each UNRULED, now each a
compared case of `lib/g7_j95b.mjs` both sides pass):

- Q9 (S1), Python's answer: `frame`'s single-quote rule counts code points. Without `u` the TS
  spells it `'(?![\ud800-\udbff][\udc00-\udfff]')[^'\n]{2,}'`: a span that is exactly one
  surrogate pair is not taken. Node moved (it blanked `'😀'`).
- Q11 (S6): a `reply-native.json` record not of the written shape (`mode`, `event`, `ts` strings,
  `parts` an array of strings, `bytes` a number, `lang`/`rawLang`/`reason` a string or null,
  `lang` a string when `mode` is `fixed`) or not strict UTF-8 is unreadable on both runtimes
  (`stateRecord`, `TextDecoder` `fatal`).
- Q8 (S5), the `capBytes` half: `capBytes` never refuses a lone surrogate; it counts as U+FFFD's
  three bytes (Buffer.from's encoding). Python moved; the summary lines naming such a path now
  answer as Node at the function level. The hook-process pin
  (`session-start/after-a-lone-low-surrogate-row`, J95-4/J95-7) keeps its answer: hookadapter's
  `_touch_summary` drops a line that cannot be encoded, as the summary's refusal dropped it.
- Q10 (S4): `lastSessionLine` with a `now` that is not a ledger stamp throws
  `RangeError: not a ledger timestamp: "<now>"` on both (Python raised ValueError with the stamp
  in single quotes; Node answered `NaN d ago`). The generated `_JsRangeError` is a ValueError.
  `touch_ref.run_j95b` names a generated error by its JS class (`_js_name`), as
  `ts2py_codec_ref._err` does.

### Adapters (J95-1C)

| Import | Python | Faithful because | Measured |
|---|---|---|---|
| `loadLang` (`assets.ts`, new) | `bantamkit.assets.load_lang(name)`, `AssetNotFound` as the JS `AssetNotFound` (`_asset_not_found`, as `loadSchema`) | Python is the reference: assets.ts ports assets.py, which the hand-written `plan` called the same way | `--suite reply-native` (plan), `test_replynative.py` |

Rows gone: `extractRefs`, `factRefs`, `FileSet`, `shortestSuffix` (`touch/refs.ts`) and `frame`
(`replynative.ts`): `context`, `hotindex`, `skills` and `skillminecore` import the generated
modules directly.

Moved: `_generated/refs.py`, `_generated/replynative.py`, `_generated/summary.py` (new),
`_ts2py_adapters.py` (five bodies out, one in), `context.py`, `hotindex.py`, `skills.py`,
`skillminecore.py` (import lines; `context`'s `shortest_suffix` answer wrapped in `_js_str`),
`dream.py` (the `scan[MATCHES]` read and its source hash). Every other generated module recompiles
byte for byte.

## J95-4 (#316 G7: `touch/repo.ts` and `touch/bashturn.ts` generated)

`touch/repo.ts` and `touch/bashturn.ts` are compiled in the G1-G7 call (after `touch/summary.ts`)
to `_generated/repo.py` and `_generated/bashturn.py`. `bantamkit/touch/repo.py` and
`bantamkit/touch/bashturn.py` are now the Python surface over them:

- `touch.repo`: the constants as ints and strings; `Repo` stays the frozen dataclass (the
  generated functions take and answer the plain object `{top, gitdir, id}`, converted at the
  crossing); `renames` answers a `dict`; `_forget_probes()` empties the two in-memory probe caches
  (tests only). `find_repo` and `relpath` kept the hand-written answer for a NUL or a cwd the OS
  cannot encode (finding F1 below) until F1 was landed as Node in J95-F (owner rulings of 2026-12-05).
- `touch.bashturn`: `snapshot` answers a `dict` (the generated `Map` converted); `changed`,
  `save_turn` and `load_turn` stayed hand-written (findings F2-F4 below) until F2-F4 were
  landed as Node in J95-F (owner rulings of 2026-12-05).

The first compile counted these refusals; each closed as said:

- `import fs from 'node:fs'` / `import path from 'node:path'` (default imports): respelled
  `import * as`.
- `path.join(common, ...head.slice(5).split('/'))` (a spread argument): `joinParts(base, parts)`,
  a loop of two-argument joins, the same path (`path.join` normalises once either way).
- `process.platform === 'win32'`: respelled `path.sep === '\\'`, true exactly on win32.
- `fs.constants.X_OK` ("unsupported global fs"): the constant `X_OK = 1`, its value on every OS.
- `fs.accessSync`: a new adapter row (below).
- `s.normalize('NFC')`: G7-4 below.
- `bashturn.ts` `Object.create(null)` as the turn file's `status`: respelled
  `Object.fromEntries(sorted entries)` (a plain object: the integer-like key order is the JS one,
  see F3); `Math.random()` in the temp name: respelled `randomBytes(4).toString('hex')`.

| # | Rule | Pinned by |
|---|---|---|
| G7-4 | `s.normalize('NFC')` and `s.normalize()` are `_js_m_normalize`: CPython's `unicodedata.normalize('NFC', s)`, with Node's answer where CPython's tables are older than Node v26.13.0's (ICU, Unicode 17.0). Measured over every code point: CPython 3.11, 3.12 and 3.13 compose 20 pairs Node composes (the Unicode 16.0 compositions of Todhri, Tulu-Tigalari, Gurung Khema and Kirat Rai; 3.14: 0), and give canonical combining class 0 to marks Node classes (56 code points on 3.11, 46 on 3.12 and 3.13, 34 on 3.14; their union, 56 in 23 ranges, is the table). A string holding none of those code points (an ASCII fast path first) is CPython's NFC; one holding any is decomposed, reordered and composed with the tables. Any other form is refused at run time (TypeError). `touch/repo.ts`'s `relPath` uses it (owner ruling Q1) | `tools/ts2py/tests/g7_4.rs` (`fixtures/g7_4_probe.ts` against what Node printed: eleven examples and a digest of 4,000 seeded strings over those code points, Hangul and a lone surrogate; green on 3.11, 3.12, 3.13 and 3.14; red with the tables switched off; `'NFD'` refused). A 100,000-string seeded corpus (J95-4 scratch `g74/`) answered as Node on all four interpreters, where plain CPython NFC was apart on 13,763 / 11,137 / 11,137 / 8,201 |

**The owner rulings this unit lands** (2026-12-04; each a compared case both sides pass, red with
the old answer back on the side that moved):

- Q1, the spelling: both runtimes answer the on-disk letter case (Python's realpath is the
  `realpathSync.native` adapter), `relPath` NFC-normalised (G7-4), a `.git` file's BOM stripped
  (the generated `trim`). `--suite hooks` `post-edit/file-path-in-another-case`,
  `cwd-in-another-case`, `gitfile-with-a-bom`, `nfd-name-on-disk-given-nfc`.
- Q7: `relPath` answers null for a file name holding a lone surrogate, high or low
  (`wellFormedText`: the text survives a UTF-8 round trip), so no touch row is written.
  `post-edit/name-lone-high-surrogate`, `post-edit/name-lone-low-surrogate`.
- Q13 policy (a): a probe whose `git --version` ran past `GIT_TIMEOUT_MS` (Node's `ETIMEDOUT`) is
  kept `GIT_PROBE_TIMEOUT_TTL_S` (60 s) in memory and on disk (`{"key", "timeout": true}`); a
  spawn error or a signal is still not kept (#347). `--suite touch-probe-retry`.
- Q14: `headPrint` reads `.git/HEAD` raw (`readFileSync(...).toString('utf8')`, no newline
  translation). `--suite touch-refs` `headPrint/HEAD with a CR inside`.
- Q15: `git()` passes `maxBuffer: GIT_MAX_BUFFER` (64 MiB, Node's default made explicit) and
  answers null past it. `--suite touch-refs` `git/output over 64 MiB`.

**Findings, pinned UNRULED until J95-F** (each landed as Node in J95-F (owner rulings of 2026-12-05), now a compared case; `lib/g7_j95b.mjs`, the `(J95-4)` specs, each beside an agreeing
neighbour; the shims keep the hand-written answer, the generated module answers Node's): F1 a cwd
or file path holding a NUL, or a cwd U+D800-U+DC7F / U+DD00-U+DFFF the OS cannot encode, is no
repository / outside it in Python, Node answers the repository above it (`touch-refs`); F2
`changed` compares entries with Python `!=` (`true` == `1`, `null` == absent), Node by
`JSON.stringify`; F3 `save_turn` writes keys in code-point order (`sort_keys`), Node integer-like
keys first; F4 `load_turn` reads `NaN` and keeps the file's key order, Node refuses `NaN` and puts
integer-like keys first (`touch-turn`).

### Adapters (J95-4)

| Import | Python | Faithful because | Measured |
|---|---|---|---|
| `spawnSync` (`node:child_process`), the two `touch/repo.ts` calls | the probe `{env, timeout, windowsHide, stdio: 'ignore'}`: `subprocess.run` with every stream DEVNULL (`_spawn_quiet`); `git()` `{cwd, env, timeout, windowsHide, encoding: 'buffer', maxBuffer}`: `Popen`, stdout and stderr each drained by a thread to at most `maxBuffer` bytes (`_spawn_capped`), the child killed and reaped on the cap or the timeout. Answers: past the timeout `{status: null, signal, error: ETIMEDOUT}`, past the cap `{status: null, error: ENOBUFS}` (one byte over; exactly the cap is no error, as Node), a spawn that fails `{status: null, error}` (the OSError: `code` its errno's name, G2-4), else `{status, signal, error: undefined, stdout: bytes}`; `windowsHide` is `CREATE_NO_WINDOW` on win32 (#208 N3) | Node's `spawnSync` measured on v26.13.0: a timeout sets `error.code` ETIMEDOUT and `signal` SIGTERM (`git()` and the probe read only `error`); an overflow of stdout or stderr ENOBUFS; a signal no error | `--suite touch-probe-retry`, `--suite touch-refs` (`git/output over 64 MiB`), `--suite touch-turn`, `--suite hooks`; `test_touch_log.py` (`test_git_on_path_retries_incomplete_probes`, `test_git_spawns_hide_the_console_window_on_windows`) |
| `accessSync` (`node:fs`, new) | `access_sync(path, mode)`: `X_OK` (1) only; `os.stat` (ENOENT and friends raise as Node), then EACCES when `os.access(path, X_OK)` is false | POSIX `access(2)` is what Node calls | `test_touch_log.py` (the PATH walk tests) |

Rows gone: `findRepo` and `relPath` (`touch/repo.ts`): generated. `realpathSync.native` (G6-11)
stays, now read by the generated `findRepo` / `relPath` / `headPrint`.

Moved: `_generated/repo.py`, `_generated/bashturn.py` (new), `_ts2py_adapters.py` (`find_repo` /
`rel_path` out; `spawn_sync`'s two new shapes and `access_sync` in), `_ts2py_runtime.py`
(`_js_m_normalize` and its tables), `skillminecore.py` (its import line: `from .repo import
find_repo, rel_path`). Every other generated module recompiles byte for byte.

## J95-5 (#316 G7: `touch/graph.ts` and `touch/recallfile.ts` generated)

`touch/graph.ts` and `touch/recallfile.ts` are compiled in the G1-G7 call (after
`touch/bashturn.ts`) to `_generated/graph.py` and `_generated/recallfile.py`. No emitter rule is
new. `bantamkit/touch/graph.py` and `bantamkit/touch/recallfile.py` are now the Python surface over
them:

- `touch.graph`: the constants as ints; `build_strong` and `build_weak` answer `dict`s (the
  generated `Map`s converted, in their order); `TouchGraph(home, repo)` keeps `home` (a `Path`),
  `repo` (the `Repo` dataclass), `path` (a `Path`) and `log` (the `TouchLog` shim) over the
  generated class (`_js`), and its `load` / `strong_print` take the reference's `(label, store)` /
  `(label, store, writable)` layers: each store is handed over as an object whose `index()` is the
  Python store's, answered as the hot index shim's generated core (`HotIndex._js`), a generated
  object as it is, or any other index (a test's stand-in with `dir`, `refresh`, `head_print`,
  `docs`) wrapped so the generated graph reads `dir` as a string, `headPrint()` and `docs()` as a
  `Map`; `writable` is `bool(...)`, as the hand-written `_layer` read it.
- `touch.recallfile`: the sentences as strings, `AMBIGUOUS_SHOWN` an int, `last_touch` a tuple,
  `history_line` over a `Repo`; `linked_names` kept the hand-written refusals (F5, F6 below) until J95-F.
- `touch/index.ts` (the barrel) is NOT compiled: its stem `index` is `storage/index.ts`'s in the
  same call, and ts2py names a module after its stem (refused: "not a distinct Python
  identifier"). Its Python counterpart stays the hand-written `touch/__init__.py`, which
  re-exports the shims' names (`relpath`, the `Repo` dataclass), not the generated ones; a barrel
  holds no behaviour.

The first compile counted these refusals; each closed as said, no Node answer moved:

- `import fs from 'node:fs'` / `import path from 'node:path'`: respelled `import * as`.
- An assignment inside an expression (`out.set(k, (bucket = []))`, four times): respelled as an
  `if` block that assigns, then sets.
- `Boolean(layer[2])`: respelled `layer[2] ? true : false` (`_js_truthy`, JS's ToBoolean).
- The private method `TouchGraph.refs`: renamed `layerRefs`. A class method's name is a method
  name to the whole call, so `refs` made `hotindex.ts`'s `parsed.refs` (a property read) a refusal
  ("method read as a value").
- `normalizeFile`'s `.replaceAll('\\', '/')`: `split('\\').join('/')` (the J94-3 respelling).
- `linkedNames`' `Math.pow`: `pyPow` (the J95-3 respelling; `0.5 ** x` for `x >= 0`).
- `fill`'s `template.replace(/\{([a-z]+)\}/g, callback)` compiled but is refused at run time (a
  replace callback is outside the subset): respelled as `split` by the grouped placeholder, each
  key at an odd index, the same matches left to right (probed on both runtimes: `$&`, a `{key}`
  value, nested braces, an unknown key, the empty template).
- `sha16Text`'s `createHash('sha256').update(text, 'utf8')`: `update(Buffer.from(text, 'utf8'))`,
  the same bytes on Node. The `hash_hex` lowering of the first spelling hashes a string under the
  G2 path policy (a U+DC80..U+DCFF code point is the byte it stands for in a POSIX file name);
  `sha16Text` hashes text, not a path, so owner ruling Q8 wants U+FFFD for every lone surrogate,
  which `buffer_from` writes.

**The owner ruling this unit lands** (2026-12-04): Q8, the `sha16Text` half (J95-1C landed
`capBytes`): `sha16Text` never refuses a lone surrogate, which hashes as U+FFFD (EF BF BD), Node's
answer (Python moved: the hand-written `sha16_text` raised UnicodeEncodeError). `--suite
touch-graph` `sha16Text/a lone surrogate` (the J95-1B pin, now a compared case with a literal per
side) and `sha16Text/a lone low surrogate U+DC80 (J95-5)` (new: red under the `hash_hex` path
policy).

**Findings, pinned UNRULED until J95-F** (each landed as Node in J95-F (owner rulings of 2026-12-05), now a compared case; `lib/g7_j95b.mjs`, the `(J95-5)` specs in `touch-graph`, beside the
agreeing `linkedNames` specs; the shim keeps the hand-written answer, the generated module, which
the generated component's `memory_recall file=` calls, answers Node's): F5 `linked_names` with a
`now` that is not a ledger stamp raises ValueError in Python, Node answers (every weak weight
NaN); F6 `linked_names` over a graph whose `strong` / `weak` is not a mapping, whose strong entry
for the path is not iterable, or whose weak entry is a non-empty non-mapping raises in Python
(AttributeError, TypeError), Node answers no edge from it.

`touch-graph` also gains three agreeing direct specs (`historyLine/a touched file with a commit
(J95-5)`, `historyLine/never touched, never committed (J95-5)`, `ambiguous/seven matches, five
shown (J95-5)`): `wire` reached `historyLine` and `ambiguous` only through `memory_recall
file=`, and a mutation of the generated subject cut or of `AMBIGUOUS_SHOWN` stayed green there.

### Adapters (J95-5)

No row added. Rows gone: `fileLinks`, `QUERY_IGNORED`, `RECALL_NEEDS_QUERY_OR_FILE`
(`touch/recallfile.ts`, since J89-6): the module is compiled in the call, so the generated
component imports them from `.recallfile`, and the ~30-line hand-written `file_links` body (the
reference's `recall_file` calls on the hand-written touch modules) and the two sentences' lazy
lookup are gone from `adapters.py`. `lib/adaptermembers.mjs` loses its `file_links` provider row.

Moved: `_generated/graph.py`, `_generated/recallfile.py` (new), `_ts2py_adapters.py`
(`file_links` and the two sentences out), `component.py` (its import lines: `from .recallfile
import QUERY_IGNORED, RECALL_NEEDS_QUERY_OR_FILE, file_links`). Every other generated module
recompiles byte for byte.

## J95-6 (#316 G7: `hooknative.ts` split out of `hookadapter.ts` and generated)

`runtime-ts/src/hooknative.ts` is new: `hookadapter.ts`'s `realDir`, the native resolver
(`resolveNativeMemory(home, transcriptPath)`, `nativeMemoryDir`, `readableFile`, the `NATIVE_*`
constants) and A's export into the host's own auto-memory (`exportToNative`, `nativeFactText`,
`collapseWhitespace`, the index line, `rankBySessionDropRule`, `tolerantFacts`), moved unchanged.
The line is the import graph: `storage/tiers.ts` imports `nativeMemoryDir` from it, so the
capability tiers no longer import the hook dispatcher, and the 14-module G7 component
(`hookadapter`, `storage/tiers` and the twelve skill modules) is gone; no G7 module is in a cycle
(scratch `scc-before.txt` / `scc-after.txt`). The mirror (`mirrorNativeWrite`, its YAML read and
`pyRealpath`) stays in `hookadapter.ts`: it is dispatch (J95-7). `hookadapter.ts` re-exports
`nativeMemoryDir`; `cli.ts` imports it from `hooknative.ts`. `hooknative.ts` is compiled in the
G1-G7 call (after `touch/recallfile.ts`) to `_generated/hooknative.py`. No emitter rule is new.

Respelled for the compiler, no Node answer moved: `fs.constants.R_OK` is the literal `4` (refused:
a member of `fs.constants`); `collapseWhitespace`'s class `[ \t\n\r\f\v]` is
`[ \t\n\r\u000c\u000b]` (refused: `\f` and `\v` inside a class). `message(e)` moved to
`runtime-ts/src/hookmessage.ts`, which is NOT compiled: its Python half is an adapter row, so the
ruled nativeError sentence (CPython's `str(OSError)` here, Node's `e.message` there) stays per side.
`nativeFactText` is exported, for its direct-call pin only.

`bantamkit/hooknative.py` is the shim; `hookadapter.py` imports every moved name from it (each
stays importable from `bantamkit.hookadapter`). `NativeMemory` / `NativeExport` stay dataclasses,
converted at the crossing. The generated `realDir`, `readableFile`, `collapseWhitespace`, index
line and `exportToNative` answer; the shim kept the hand-written answer where the generated one
would move a Python answer to Node's without a ruling (the sweep below), until J95-F removed
every such hold (S1-S5 landed as Node in J95-F (owner rulings of 2026-12-05)):

- `_resolve_native_memory` and `native_memory_dir` stay the hand-written resolver (S3, S4).
  `storage/tiers.py` rebinds the generated tiers' `native_memory_dir` to it (a `[[rebound]]` row,
  so compiled code reads it at call time too), so `bantamkit_status`'s host-data tier keeps it.
- `_real_dir` keeps `os.path.realpath` for a path the native realpath cannot resolve (it does not
  exist; S1) and for a NUL or an unencodable lone surrogate (S2).
- `_native_fact_text` keeps `json.dumps(ensure_ascii=False)` for a description holding a lone
  surrogate (S5).

**The owner ruling this unit lands** (2026-12-04): Q1, the `realDir` half. `realDir` answers the
directory as the disk spells it (realpath(3), the `realpath_sync_native` adapter J95-4 added), so
HOME given in another case, or NFC where the disk holds NFD, names the store the disk names.
Python moved (the hand-written `_real_dir` was `os.path.realpath`, which keeps the spelling
given); Node did not. An absolute directory is not NFC-normalised (only `relPath` is, J95-4):
normalising one would make Node's own profile root (NFC, from HOME) differ from the store root it
resolves on disk (NFD). `--suite hooks` `realdir/home-in-another-case/SessionStart` and
`realdir/home-nfc-given-nfd-on-disk/SessionStart` (new; the `/Stop` pair agree before and after),
`--suite storage-tiers` `realDir/a directory spelled in another case (Q1, J95-6)` and
`realDir/NFC given, NFD on disk (Q1, J95-6)`: red with the hand-written `_real_dir`.

**Findings, pinned UNRULED until J95-F** (each landed as Node in J95-F (owner rulings of 2026-12-05), now a compared case; `lib/g7_j95b.mjs`, the `(J95-6)` specs in `storage-tiers`, each
beside an agreeing neighbour; the shim keeps the hand-written answer): S1 `realDir` of a dangling
link (Python follows it to the target, Node answers the link; a missing name below a link the
same); S2 `realDir` of a path holding a NUL (Python ValueError, Node the path); S3 an override or
`autoMemoryDirectory` edged with U+0085 / U+001C-U+001F (`str.strip` strips them, JS `trim` does
not) or U+FEFF (the reverse); S4 a `settings.json` holding `NaN` / `Infinity` (CPython's `json`
reads it and the directory answers; `JSON.parse` refuses: no settings answer, host data off on
Node); S5 `nativeFactText` of a description holding a lone surrogate (written raw, against
`JSON.stringify`'s `\udc80`; the export never hands one over).

### Adapters (J95-6)

Row gone: `nativeMemoryDir` (`hookadapter.ts`): `hooknative.ts` is compiled in the call, so the
generated tiers import it from `.hooknative`; it existed only because the tiers imported the
dispatcher. Row added: `message` (`hookmessage.ts`, `hook_message`: `str(error)`, or the class
name when that is empty) and a `[[rebound]]` row (`storage/tiers.ts`, `native_memory_dir`).
Widened: `appendFileSync(path, string)` (UTF-8, as `_node_utf8` encodes it), `writeFileSync(path,
string, {flag: 'wx'})`, `accessSync(p, 4)` (R_OK beside X_OK). `lib/adaptermembers.mjs` is
unchanged (no provider row named the removed function).

Moved: `_generated/hooknative.py` (new), `_generated/tiers.py` (its import of
`native_memory_dir` and the rebound binding), `_ts2py_adapters.py` (`native_memory_dir` out,
`hook_message` in, the three widened rows). Every other generated module recompiles byte for byte.

## J95-7B (#316 G7: `hookadapter.ts` generated, the hook dispatch's sync core)

`runtime-ts/src/hookadapter.ts` is compiled in the G1-G7 call (`_generated/hookadapter.py`); its
process steps stay in `hookio.ts` (not compiled) behind adapter rows. No emitter rule is new and no
emitter rule changed: every other generated module recompiles byte for byte (`_ts2py_adapters.py`
aside, re-emitted with the rows below).

### Adapters (J95-7B)

New rows (`hookio.ts`, kind `function`), each so a runtime keeps its own answer:
`promptChars` → `hook_prompt_chars` (the ruled `promptFingerprint.chars`: UTF-16 units on Node,
code points on Python) and `mirrorRefusal` → `hook_mirror_refusal` (Node catches every error the
mirror's save throws; Python re-raises an `OSError`, the hand-written answer, held for J95-F: owner
ruling H3 of 2026-12-05 is "as Node"; J95-F removed the row).
J103-A2 removed `promptChars` and `cutOut` (`hook_cut_out`) too: the dispatch counts and cuts by
code point on both (`[...prompt].length`, `pysem.pyCut`), which ts2py compiles.

Widened (`tools/ts2py-bantamkit/adapters.py`, probe `tests/j95_7b.rs` against Node v26.13.0, each
piece red under a mutation): `write_file_sync(fd, string)` writes the string's UTF-8 (a lone
surrogate as U+FFFD) at the descriptor's position and leaves it open, and `(path, string)` with no
options is `'utf8'`; `Hash.update(string)` with no encoding is `'utf8'`, and with `'latin1'` takes
each UTF-16 unit's low byte.

`ref/ts2py_ref.py` and `lib/adaptermembers.mjs` gained the dict producers `hook_compact_child`
(`CompactChild`), `hook_dream_child` (`DreamChild`) and `hook_update_signal` (`UpdateSignal`).

Sixteen `[[rebound]]` rows (`hookadapter.ts`): every name `bantamkit/hookadapter.py` rebinds on the
generated module (`find_repo`, `rel_path`, `changed`, `save_turn`, `load_turn`,
`resolve_native_memory`, `real_dir`, `native_memory_dir`, `session_line`, `random_bytes`,
`hook_write_stdout`, `via_enabled`, `mode`, `parse_frontmatter`, `compact_line`,
`last_session_line`). Without them the pure build read the rebinds and the compiled build did not
(mypyc binds imports early): the compiled gate failed the reply-native non-UTF-8 test, the
`via_enabled` seam test and the `after-a-lone-low-surrogate-row` pin, and passes with them.
**J103-B1 (owner ruling R5):** the `parse_frontmatter` row is gone (the mirror no longer reads with
PyYAML; `hookadapter.ts` reads with `parseFrontmatterCodec`) and a `parse_frontmatter_codec` row
takes its place, for the named `!!set` hold ONLY (BLOCKED-ON-OWNER Q4). **J103-B5 (owner ruling
Q4):** that row is gone with the hold; the mirror calls the codec adapter directly.

## J96-2 (#316 G8: `htmlentities.ts` and `charsets.ts` generated)

`runtime-ts/src/htmlentities.ts` (the 2,231 HTML5 entities) and `runtime-ts/src/charsets.ts` (the
CPython 3.12.13 codec registry: 121 modules, 326 aliases, 72 single-byte tables, 10 CJK
single-byte rows) are compiled in the G1-G7 call, now G1-G8 (`_generated/htmlentities.py`,
`_generated/charsets.py`). No emitter rule is new and no emitter rule changed; no runtime helper
and no adapter row was added. Every other generated module recompiles byte for byte, the runtime
and the adapters included. Neither module uses a bitwise operator, so the 32-bit lowering J96-1
names (`<< 24` going negative, `^`, `>>>`, `&=` above 2**31) is left to the `docread` units.

Two refusals, each closed by respelling the TypeScript (Node's value is unchanged: every export of
`dist/charsets.js` and `dist/htmlentities.js` serialised before and after, entries in JS order,
compared equal):
- `charsets.ts` `CODEC_ALIASES`: 36 "unsupported integer-like property key" (`"1252": "cp1252"`, ...).
  The generator (`runtime-ts/scripts/charsets-table.py`) now writes it as `Object.fromEntries` of
  sorted `[name, module]` pairs (G1-18, `_js_object_from_entries`). The object is the same one:
  `Object.keys` puts the integer-like names first in both spellings, and the generated dict is
  enumerated through `_js_own_keys`, which does the same. Lifting the literal refusal instead would
  be a new emitter rule; not needed here.
- `htmlentities.ts` `HTML5_ENTITIES`: "unsupported call of a computed callee" (an arrow called in
  place). Now a named function `entityMap()` called once; `FLAT` is untouched.

Pinned by `--suite charsets` (seven `generated (J96-2)` cases: each of the five exports of the
generated Python against `dist/`, entry for entry in JS order; `HTML5_ENTITIES` against the live
`html.entities.html5`; `_codecs312` against the port's registry) and `--suite ts2py` / pytest
`test_ts2py_fresh` (the two committed files, byte for byte). Red under a mutation of one table
character, one alias, one entity, or the shim (J96-2 report).

No Python caller reads the generated modules yet. `bantamkit/_codecs312.py` keeps its literal of the
same registry (held equal to the generated `CODEC_MODULES` / `CODEC_ALIASES` by `--suite charsets`):
reading it from the generated module was tried and measured, and the import costs once per process
what the literal does not (first `codec_module` call, best of 7: 0.114 -> 0.292 ms pure, 0.113 ->
0.586 ms compiled; the reader's small MHTML row 1.436 -> 1.628 / 1.353 -> 1.746 ms); a module holding
the registry alone still imported in 0.19-0.21 ms. Decoding stays on CPython's C codecs (`stdlib312.codec_decode`): a Python loop over the generated
`SINGLE_BYTE_TABLES` is 57-92x slower on 1 MiB (J96-2 report). The entity map has no Python caller
either (`docread.py`'s `html.unescape` reads `html.entities.html5`, equal to it on 3.11-3.14).

## J96-3 (#316 G8: `repomap.ts` generated)

`runtime-ts/src/repomap.ts` is compiled in the G1-G8 call (`_generated/repomap.py`) and
`bantamkit/repomap.py` is a shim over it that keeps its public names (36 at f32caa4a, counted
with `vars()`; `field` restored by J96-X). No emitter rule is new and
no emitter rule changed; no runtime helper and no adapter row was added (the module reaches `join`,
`readdirSync`, `statSync`, `pyReadText`, `cmpCodepoint` and `Buffer.byteLength` through rows that
were already there). One `[[rebound]]` row is new: `repomap.ts` `path_join` (below). Every other
generated module recompiles byte for byte, the runtime and the adapters included.

Refusals, each closed by respelling the TypeScript with Node's answer unchanged (the 17,700-call
sweep below agrees with the v0.40.0 Python on every call after the respelling, and `--suite repomap`
compares every stage):
- `.charAt(i)` (9 uses): unsupported method. Each site is bounds-guarded, so `line[i]!` is the same
  one-unit string.
- `new Array<number>(n).fill(0)` (3 uses): `new Array(n)` and `.fill` are refused. A local
  `zeros(n)` pushes `n` zeros.
- `.count`, `.used`, `.listing` read off a value whose type is not a declared annotation (J87-12:
  a data field named like a method is refused unless the receiver's declared type is a plain type
  reference): `const out: Rendered = render(...)`, and `countOf(o: Omission)` for the footer's
  `Map.get` result (`Omission | undefined` and an `as` cast are not plain references).

Respelled for speed, Node's answer unchanged (the generated module first ran 6.2x slower than the
hand-written Python on a copy of this repository, 11.8 s against 1.9 s):
- `referenceNames`' character loop (`isNameStart` / `nameAt`, one `_js_less` / `_js_ge` per
  character, which compare strings by UTF-16 unit) is the regex `NAME_RUN` with `String.match`,
  which runs in `re`. The class is ASCII, so the two scans stop at the same place on both sides;
  pinned by `test_reference_names_read_the_ascii_identifier_class_with_dollar` (red under a
  `NAME_RUN` without `$`, which `--suite repomap` does not see).
- `scanTree` strips a file once (`definitionsIn` / `namesIn` over the stripped lines) where it
  stripped twice, and the definition scan skips a line that cannot open a definition
  (`PYTHON_HEAD`, `ECMA_HEAD`) before the per-character work.
- `stripNoncode` wraps the replaced text in `String(...)`: `.replace` is also a method of a class the
  multi-module call compiles, so it lowers to `_js_dispatch` and the result loses its `str` fact
  (every later string call on `lines` went generic). `String()` proves it again.

The `[[rebound]]` row: `bantamkit/repomap.py` rebinds `_generated.path_join` to
`os.fspath(Path(a) / b)`, the join the hand-written walk and scan used. Node's `path.join`
normalises `..` lexically and the `Path` join leaves it to the file system, so the two runtimes
already differed at v0.40.0 on a root or a `files` entry holding `link/..`, and on an absolute
`files` entry (which `Path` lets replace the root). The rebinding keeps Python's answer; mypyc binds
imports early, so the row is what lets the compiled module read the rebound name. The shim also
raises where the hand-written module raised and the generated one does not (a NUL in a path;
`None` or a float where an `int` option was computed with, which `??` and JS arithmetic accept).
Those 13 calls are `UNRULED DIVERGENCE (J96-3)` cases in `--suite repomap`
(`tools/conformance/lib/repomap_j96.mjs`, one literal per side); `docs/porting.md`, *G8 as it
stands*, has the sweep and the timings.

## J96-4 (#316 G8: `docread.ts` generated over seams that keep Python's parsers)

`runtime-ts/src/docread.ts` and `runtime-ts/src/docerror.ts` are compiled in the G1-G8 call
(`_generated/docread.py`, `_generated/docerror.py`). No emitter rule is new and no emitter rule
changed; no runtime helper was added. The constructs J96-1 counted (`abstract`, `super`, `^`, `>>>`,
`&`, `|`, `&=`, `fromCharCode`, `replaceAll`, `Uint8Array`, `Array.from`, `readUInt*LE`,
`readBigUInt64LE`) all sat in the primitives, and the primitives moved out of the compiled source:
`runtime-ts/src/docseams.ts` (not compiled) holds the zip reader and inflate, crc32, the XML
parser, the HTML parser and `unescape`, the MIME walk, the quoted-printable / uuencode decoders,
the charset decode stack, the UTF-8 scan and the path / stat seams, moved verbatim. `docread.ts`
re-exports every name it exported before, so Node's surface is unchanged. Every other generated
module recompiles byte for byte; the runtime is unchanged; the adapters gain the rows below.

`docerror.ts` holds `DocumentReadError` alone so `docseams.ts` can raise it without an import
cycle through `docread.ts`.

### Adapters (J96-4)

39 rows, `module = "runtime-ts/src/docseams.ts"`, each with its `why`: 32 functions
(`doc_*`), two imported classes (`DocZipReader` over `zipfile.ZipFile`, `DocXmlElement` over
`ET.Element`) and five error classes. Each Python half is the hand-written reader's own primitive
(`bantamkit/docread.py`, imported on first use, or the CPython call it made), so the generated
reader answers as the hand-written one did. A library error a compiled `catch` must see
(`zipfile.BadZipFile`, `ET.ParseError`, `zlib.error`, `KeyError`, `RuntimeError` /
`NotImplementedError` from `ZipFile.read`) is restated as a class that subclasses BOTH `_JsError`
and the library's class: `_js_catch` re-raises anything that is neither a `_JsError` nor an
`OSError`, and a restated error that escapes is still the class the hand-written reader let
through. `Buffer.from(string, 'latin1')` is added to the existing `Buffer.from` row (one byte per
UTF-16 unit, its low 8 bits, as Node's `latin1` writer): the magic numbers are spelled that way.

Pinned by `runtime-py/tests/test_docread_seams.py` (each seam's two halves asked the same 632
questions, answers equal; red under a one-bit change to a half) and `--suite ts2py`'s adapter
members (the `ZipReader`, `XmlElement` and `ZipMemberUnreadable` classes, the `Utf8Scan`,
`MimeLeaf` and `infolist` dict shapes, `ref/ts2py_ref.py` samples).

### Refusals, each closed by respelling the TypeScript (Node's answer unchanged)

- `.exists`, `.named`, `.count`, `.index` read off a value whose declared type is not an interface
  or a type literal (J87-12; other compiled modules declare methods of those names):
  `const st: StatSeen = statPath(path)`, and `namedOf`, `countOf`, `indexOf` over a type-literal
  parameter.
- `.find(tag)` on an `XmlElement`, read as `Array.prototype.find`: an alias method `first(tag)`.
- `extractText` / `extractMhtml` / `extractHtml` called through `EXTRACTORS` with two arguments:
  a compiled function refuses an argument it does not declare where JS drops it, so each declares
  an unread `_opened: ZipReader | null = null`. (An arrow wrapper is refused outside a callback.)
- Parameter properties in `Omission` / `Part` / `Document` / `Page` / `Container`: declared
  `readonly` fields assigned in the constructor, same order. `BUILTIN_DATE_FORMATS` an object keyed
  by integers: a `ReadonlyMap<number, string>`. `columnLetter`'s `fromCharCode`: a
  `COLUMN_ALPHABET` index. The mhtml `forEach((x, i) => ...)`: an indexed loop.
- `BINARY_CONTROL`, built from `TEXT_CONTROLS` with `fromCharCode`, is the literal class
  `/[\x00-\x08\x0e-\x1a\x1c-\x1f]/`: the same 26 hits over all 65,536 UTF-16 units.

Proven Node-neutral by `node --test test/docread.test.mjs test/document-cache-and-bounds.test.mjs`,
`npm test` and `--suite docread` (2,509 cases, 0 failures, as at J96-1).

## J96-P (#316 G8: the generated reader's speed, and its zips closed)

No emitter rule is new or changed. One runtime fast path (G8-1); every other gain is a respelling
of `docread.ts` or a coarser seam in `docseams.ts` (the adapters below). Every other generated
module recompiles byte for byte.

| id | rule | status | pinned by |
|---|---|---|---|
| G8-1 | `_js_code_units(s)` of a `str` longer than `_JS_UNITS_LONGEST` is `_js_code_units_of(s)`, held by identity in `_JS_UNITS_LAST`, WITHOUT a lookup in `_JS_UNITS`: such a text is never stored there (J90-3), so the lookup could only miss, and it hashed the whole text to miss (4 ms for the 10.8 M-character text row of the `text-large` bench). A text at or under the bound takes the dict as before. The units are the same either way | runtime (new) | `tools/ts2py/tests/j96p.rs` (long texts of BMP, astral and lone-surrogate characters, each a `str` whose `__hash__` raises: never hashed, held by identity, never cached; 3,018 seeded short and boundary texts against `_js_code_units_of`); red with the lookup restored (`AssertionError: hashed a long text`) |

### Respellings of `docread.ts` (Node's answer unchanged)

- `textKind`: the per-code-point `isBinaryControl` loop is `BINARY_CONTROL.test(text)` (the J96-4
  literal class, which hits the same 26 units). `isBinaryControl` stays exported as the
  per-code definition `test_docread.py` compares the class with.
- `decodeHead` / `extractText`: `utf8Prefix(buf, final)` (below) where `utf8Scan` was followed by a
  second decode of the valid prefix.
- `sharedStrings`, `sheetRows`, `extractDocx`'s paragraph walk and `textRows` call the seams below.
- `zipKind`, `sniff`, `extract`, `extractXlsx`, `extractDocx` close the `ZipReader` they opened
  (`try` / `finally`), as the hand-written reader's `with zipfile.ZipFile(...)` blocks did.

### Adapters (J96-P)

Five new rows, `module = "runtime-ts/src/docseams.ts"`, and the method `close` added to the
existing `ZipReader` row (235 `[[adapter]]` rows before J96-P, 240 after; the `docseams.ts` rows
39 -> 44, counted by J96-X), each with its `why`, each Python half the hand-written reader's own
loop:

- `utf8Prefix(buf, final)` -> `doc_utf8_prefix`: `{text, invalidAt, reason}`, one incremental
  decode (`utf8Scan` then `decodeUtf8` of the valid prefix on Node).
- `sheetTally(root, shared, dateStyles, budget)` -> `doc_sheet_tally`: one worksheet's rows and
  its blank / dated / unplaced / duplicated tallies (the `sheetRows` cell loop, `cellText` and the
  `pyIndex` copy moved verbatim on Node; `_sheet_rows`'s loop over the `ET.Element` in Python).
  `budget` is the caller's `{remaining, total, dropped}`, updated in place on both sides; a cell
  past the column bound raises the generated `DocumentReadError`.
- `sharedStringTexts(root)` -> `doc_shared_string_texts`, `paragraphRows(root)` ->
  `doc_paragraph_rows`, `textRows(text)` -> `doc_text_rows`.
- `ZipReader.close()` (method row): `ZipFile.close()` in Python, a no-op on Node (a `Buffer`
  holds no descriptor).

Pinned by `runtime-py/tests/test_docread_seams.py` (785 questions to both halves, answers equal;
red under a one-off column in the Python half; every `ZipReader` the reader opens is closed on a
read, a refusal and a raise, red with `close` a no-op; no `ResourceWarning` under `-W error`) and
`--suite ts2py`'s adapter members (`Utf8Prefix`, `SheetTally` shapes, `ZipReader.close`).

## J96-X (#316 G8: the G8 review's findings fixed)

One emitter rule is new (G8-2). Regenerating the G1-G8 call with it changed `_generated/docread.py`
and `_generated/repomap.py` only (the two modules with `[[rebound]]` rows whose names are called
from their own module); every other generated module recompiles byte for byte.

| id | rule | status | pinned by |
|---|---|---|---|
| G8-2 | A call, from its own module, of a function a `[[rebound]]` row names emits the guarded entry by name (`f(...)`, read from the module's globals at call time, `@_js_late` under mypyc), never the typed body (`_f__typed(...)`) a proven call took before, and the call's value carries NO fact: what a caller rebinds `f` to may answer anything. `ModuleCtx.rebound` holds the row names of the module being compiled (`lib.rs`, from `host.rebound` by display path); a typed callee still counts as wrapped. Before G8-2 a shim that rebound `repomap.scan_definitions` (or, through a `[[rebound]]` row, any name read by its own module) was reached from outside the module only | emitter (new) | `tools/ts2py/tests/g8_2.rs` (the plain compile calls `_scale__typed(2)`; with rows for `scale` and `_shout` the calls are `scale(2)` / `_shout("a")`, each `@_js_late`; under Python, rebinding both on the module changes `both()` from `6 A` to `S X`); red at 72839ee7 (both tests fail: `_scale__typed(2)` emitted, the rebinding not reached); `runtime-py/tests/test_shim_rebinds.py` end to end |

### `[[rebound]]` rows (J96-X)

15 new rows (12 -> 27), each a name the hand-written module read at call time and a shim rebinds
on the generated module when a caller rebinds it on `bantamkit.docread` / `bantamkit.repomap`:
`repomap.ts` `language_of`, `strip_noncode`, `scan_definitions`, `reference_names`,
`walk_sources`, `build_graph`, `pagerank`, `select_definitions`, `cmp_codepoint`; `docread.ts`
`sniff`, `_refuse`, `_nonempty`, `_plain_rows`, `column_letter`, `DocumentReadError`.

### Adapters (J96-X)

Five new rows, `module = "runtime-ts/src/docseams.ts"` (240 `[[adapter]]` rows -> 245; the
`docseams.ts` rows 44 -> 49), each with its `why`:

- `decodeLeaf(leaf)` -> `doc_decode_leaf`: a MIME leaf's text, through `docread._decoded_body(part)`
  where a caller rebound it (`decodeBody` of the leaf's payload and charset otherwise).
- `hasBinaryControl(text)` -> `doc_has_binary_control`, `binaryControl(text)` ->
  `doc_binary_control` (`[text before, code]` or `null`): `textKind`'s and `extractText`'s
  binary-framing test, through `docread._BINARY_CONTROL`, `_is_binary_control` and
  `_TEXT_CONTROLS` where a caller rebound them.
- `refusalFrom(err, refusal)` -> `doc_refusal_from`, `missingMember(zf, name, refusal)` ->
  `doc_missing_member`: the refusal to throw. On Node the refusal itself; in Python the refusal
  raised `from None` inside a handler of the library's own error (the `BadZipFile`, `ParseError`,
  `KeyError` ... the hand-written reader caught), so `__context__` and `__suppress_context__` are
  what they were.

### Respellings (Node's answer unchanged)

- `zipKind` closes the reader in a `finally` (it closed only in its `catch`, which a library error
  the `catch` did not name, a `UnicodeDecodeError` of a member name, never entered).
- `textKind` / `extractText` call `hasBinaryControl` / `binaryControl`; `extractMhtml` calls
  `decodeLeaf`; `openZip`, `parsePart`, `readMember` throw `refusalFrom(...)` / `missingMember(...)`.
- `repomap.ts`: `scanTree` calls `scanDefinitions` and `referenceNames` (as `_scan_tree` did), and
  `stripNoncode` memoises its last text during a scan so the two calls strip once.

Pinned by `runtime-py/tests/test_shim_rebinds.py` (52 docread and 29 repomap rebindings against
f32caa4a's answers), `test_docread_seams.py` (the refusal context for six library errors, the
class's module, hand-built parts, the fd count, the HTML head window, the optional members' error
set) and `--suite ts2py`'s adapter members.

## J98-3 (#316 G8: the owner's repomap rulings of 2026-12-10)

No emitter rule and no runtime helper is new or changed.

- `[[rebound]]` rows 27 -> 26: `repomap.ts` `path_join` is retired. The path calls were ruled
  "Python, OS path semantics": `repomap.ts` joins with `pyJoin` (an existing `[[adapter]]` row,
  `py_join`, `str(PurePath(...))`), the answer the shim's `Path(directory) / name` rebinding gave,
  so the shim no longer rebinds anything for the join.
- `[[adapter]]` rows 246 -> 247 (the `memory/pyfs.ts` rows 44 -> 45): `pyJoinKeepingTrailingSep` ->
  `py_join_keeping_trailing_sep`, the scan's join of a `files` entry. The Python half is `py_join`;
  the Node half is `pyJoin` with a trailing separator kept, as `path.join` kept it. That difference
  is not ruled and is pinned UNRULED in `--suite repomap` (`files-entry-with-a-trailing-slash`).

## J97-2 (#316 G9: `versioncmp.ts` and `updatecheck.ts` generated)

`runtime-ts/src/versioncmp.ts` (`compareVersions`, moved out of `npminstall.ts`, which re-exports
it, as `selfupdate.ts` does) and `runtime-ts/src/updatecheck.ts` are compiled in the G1-G9 call
(`_generated/versioncmp.py`, `_generated/updatecheck.py`). No emitter rule is new and no emitter
rule changed; no runtime helper was added. Every other generated module recompiles byte for byte;
the runtime is unchanged; the adapters gain the rows below.

The primitives where the two runtimes answer from their own libraries moved out of the compiled
sources, verbatim or as a new name around code that was there: `runtime-ts/src/versionseams.ts`
(`versionKey`, `compareKeys`) and `runtime-ts/src/updateseams.ts` (`readRecordText`,
`parseRecordText`, `trimText`, `updateCommand`, `fill`, `RECORD_KEY`), neither compiled.

### Adapters (J97-2)

Eight rows (245 `[[adapter]]` rows -> 253), each with its `why`; each Python half is the
hand-written code the TypeScript was ported from:

- `versionseams.ts` `versionKey` -> `vc_version_key` (`selfupdate._version_key`: `isdigit()` and an
  exact `int()`; V1-V3), `compareKeys` -> `vc_compare_keys` (the rest of the hand-written
  `compare_versions`: pad with `(0, 0, '')`, one list comparison; V1, V4). One seam for the whole
  order rather than one per part: the generated loop around a per-part seam cost the Python
  comparator 2.5x its hand-written time.
- `updateseams.ts` `readRecordText` -> `uc_read_record_text` (`Path.read_text('utf-8-sig')`;
  `FileNotFoundError` / `NotADirectoryError` absent, other `OSError` and `ValueError` unreadable),
  `parseRecordText` -> `uc_parse_record_text` (`stdlib312.json_loads`; U1, U4: a `RecursionError`
  propagates; the 9,997 depth check moved out to the generated `loadRecord` at 512 in #316 J103-A3), `trimText` -> `uc_trim_text` (`str.strip`; U2, U3), `fill` -> `uc_fill`
  (`str.format`), `updateCommand` -> `uc_update_command` (the shim's `update_command`, read at call
  time, so a rebinding reaches the sentence; asked only in the available arm), `RECORD_KEY` ->
  `UC_RECORD_KEY` (`kind = "constant"`, `pypi`; ruled, J57-5).

### `[[rebound]]` rows (J97-2)

Five new rows (27 -> 32), `module = "updatecheck.ts"`: `_checked_date`, `_latest_in`,
`compare_versions`, `_version_shaped`, `_date_prefix`. The shim's `_sync` sets them on the
generated module while a caller has rebound `_checked_date`, `_latest_in`, `compare_versions`,
`_VERSION` or `_DATE_PREFIX` on `bantamkit.updatecheck` (the last two through a bridge that asks
the caller's pattern; `compare_versions` through one that reads its answer by Python's `<` and
`==`, as the hand-written `decide` did).

### Respellings of `updatecheck.ts` (Node's answer unchanged)

- `loadRecord(path).record` read as a value is refused in the multi-module call (a method name read
  as a value): `readRecord` destructures `const { record } = loadRecord(path)`.
- `Object.prototype.hasOwnProperty.call(entry, 'checked_at')` is `Object.hasOwn(entry, ...)`;
  `record[key]` is `Object.hasOwn(record, key) ? record[key] : undefined` (`_js_own_get`).
- `versionShaped(text)` and `datePrefix(text)` are names of their own (the rebinding points of
  `_VERSION` / `_DATE_PREFIX`); `datePrefix` is `DATE_PREFIX.test(text) ? text.slice(0, 10) : null`
  (the prefix the ASCII pattern admits is its first ten characters), not `exec(text)?.[1]`.
- `decide` / `updateStatus` / `updateLine` take `command?: string` and ask `updateCommand()` only
  in the available arm.

Pinned by `runtime-py/tests/test_shim_rebinds_updatecheck.py` (28 rebindings against e2aabb5f's
answers), `test_updatecheck.py` (the generated modules' imports and adapter names, direct calls
with values no JSON text holds, a rebound comparator read by Python's rules), `--suite updatecheck`
and `--suite version` (J97-1's V/U pins unchanged) and `--suite ts2py`.

## J97-3 (#316 G9: `mcpreport.ts` generated)

`runtime-ts/src/mcpreport.ts` is compiled in the G1-G9 call (`_generated/mcpreport.py`). No emitter
rule is new and no emitter rule changed; no runtime helper was added. Every other generated module
recompiles byte for byte except `_generated/statusline.py`, whose `resolve_event_log_path` is now
imported from the generated `mcpreport` instead of the adapters; the runtime is unchanged.

The primitives where the two runtimes answer from their own libraries moved out of the compiled
source, verbatim or as a new name around code that was there: `runtime-ts/src/mcpreportseams.ts`,
not compiled.

### Adapters (J97-3)

Eleven rows added and one retired (253 `[[adapter]]` rows -> 263), each with its `why`; each Python
half is the hand-written `bantamkit/mcpreport.py` code the TypeScript was ported from:

- `readLogText` -> `mr_read_log_text` (`Path.read_text(encoding="utf-8", errors="replace")`,
  universal newlines; an `OSError` is `None`), `loadsOrNull` -> `mr_loads_or_null`
  (`stdlib312.json_loads`, `ValueError` is `None`; M2: a `RecursionError` propagates),
  `timestampMs` -> `mr_timestamp_ms` (the whole hand-written `parse_timestamp`: `re` `\d`, `int()`
  and its integer arithmetic; M1. One seam for the stamp rather than one for its digits: the
  generated arithmetic over JS numbers was a third of a small report's time).
- `callArm` -> `mr_call_arm` (the three call patterns in order, `int()` of the number, seconds
  times 1000 in Python's integers; M1, M3), `errorTool` -> `mr_error_tool` (`_ERROR_TOOL`).
- `sortedBy` -> `mr_sorted_by` (`sorted(items, key=key)`: numbers by value, strings by code point,
  stable; the generated comparator sort cost more than the report), `p50` -> `mr_p50`,
  `durationText` -> `mr_duration_text` (`sorted`, `min`, `max` and an f-string over Python's
  integers; M4), `pairKey` -> `mr_pair_key` (the tuple the hand-written dicts were keyed by; P1),
  `numberText` -> `mr_number_text` (`f"{n}"`), `hostPlatform` -> `mr_host_platform`
  (`sys.platform`).
- Retired: `mcpreport.ts` `resolveEventLogPath` (J95-1C's row to the hand-written function), now
  that the module is compiled; `statusline.ts` imports the generated function.

### `[[rebound]]` rows (J97-3)

Twenty new rows (32 -> 52), `module = "mcpreport.ts"`: `parse_timestamp`, `_clean`,
`mr_timestamp_ms`, `mr_call_arm`, `mr_error_tool`, `format_timestamp`, `parse_host_line`,
`pair_calls`, `default_host_log_root`, `resolve_host_log_root`, `host_log_files`, `scan_host_log`,
`parse_event_line`, `scan_event_log`, `_all_candidates`, `join`, `mr_duration_text`,
`_lines_or_none`, `escape_ascii`, `render`. The shim's `_sync` sets them on the generated module
while a caller has rebound the hand-written name they stand for on `bantamkit.mcpreport` (the
function itself, or for the seams `_TS` / `_DAYS_BEFORE_MONTH`, `_CALL_*`, `_ERROR_TOOL`,
`_TOOL_TOKEN` / `_SESSION_TOKEN`, `_candidates` and `_p50`), through a bridge that converts the
generated module's dicts to the dataclasses and back.

### Respellings of `mcpreport.ts` (Node's answer unchanged)

- Renamed imports, `.shift()`, the `process` global, destructured parameters, a method name read
  as a value (`bucket.values`, `events.events`), `calls.map(anchorMs)` over untyped values and
  functions defined inside a loop are refused in the subset: `pairCalls` keeps a queue with a head
  index, `render` walks its buckets and sessions with loops over named interfaces
  (`DurationBucket`, `SessionCalls`), `buildReport` destructures `const { events: list } = events`,
  and sort keys are top-level functions handed to `sortedBy`.
- `join`'s candidate edges come from `allCandidates`: the same predicate (`lo <= ts && ts <= hi`,
  the bounds computed once per call exactly as the per-pair scan computed them) asked only of the
  calls of the event's tool; a tool with at most 4,096 pairs asks them all in index order, a busier
  one is swept by interval (`sweepTool`), and each event's list is ascending as before.
- `resolveHostLogRoot` asks for the platform and home only when there is no override, as the
  hand-written `platform or sys.platform` / `home or Path.home()` did.

Pinned by `runtime-py/tests/test_shim_rebinds_mcpreport.py` (36 rebindings against c975baf9's
answers), `test_mcpreport_seams.py` (each seam's Python half, M3, M4 and P1 per side),
`test_mcpreport.py` (unchanged), `--suite mcpreport` (J97-1's M1 / M2 pins unchanged; three new
UNRULED pins for M3 and M4) and `--suite ts2py`.

## J97-4 (#316 G9: `hostinstall.ts` generated)

`runtime-ts/src/hostinstall.ts` is compiled in the G1-G9 call (`_generated/hostinstall.py`). One
runtime rule is new (G9-1); no emitter rule changed. Every other generated module recompiles byte for
byte except `_generated/tiers.py`, whose `has_bantamkit_hooks` is now imported from the generated
`hostinstall` (a `[[rebound]]` name) instead of the adapters, and `_ts2py_runtime.py` (G9-1).

The per-runtime pieces moved out of the compiled source, verbatim or as a new name around code that
was there: `runtime-ts/src/hostinstallseams.ts`, not compiled.

| rule | what | kind | pinned by |
|---|---|---|---|
| G9-1 | `new Map(entries)` / `new Set(items)` whose argument is `undefined` is an empty collection, as with `null`: `_JsMap` / `_JsSet` skip `_JS_UNDEFINED` instead of iterating it. An optional parameter left out reaches the constructor as `_JS_UNDEFINED` (`hostinstall.ts`' `pyDict()` was the first caller); before, a `TypeError` where Node answers an empty Map | runtime (fix) | `tools/ts2py/tests/g9_1.rs` (`mk()`, `mk(undefined)`, `st()`, `st(undefined)` and two filled ones against Node's printed answer); red before (`'_JsUndefined' object is not iterable`) |

### Adapters (J97-4)

Twenty-three rows added and one retired (263 `[[adapter]]` rows -> 285), each with its `why`. Each
Python half of a `hostinstallseams.ts` row is the hand-written `bantamkit/hostinstall.py` code,
which the shim keeps, read from `bantamkit.hostinstall` at call time (so a rebinding there is the
one asked):

- Paths: `configPath` -> `hi_config_path` (`host_config_path`, its refusal included),
  `settingsPath` -> `hi_settings_path` (`claude_settings_path`), `pathExists` -> `hi_path_exists`
  (`stdlib312.path_exists`; D11).
- The file: `readConfig` -> `hi_read_config` (`_read_config`: D2-D5, D7, D12, D14), `writeConfig` ->
  `hi_write_config` (`_write_config`, `_detected_indent`, `_dump_host_json`, `_write_target`: D8,
  D13, D14, key order, indent, mode, atomic replace, a symlink written through), `backupTarget` /
  `backup` -> `hi_backup_target` / `hi_backup`, `probeSettings` -> `hi_probe_settings` (the
  hand-written `has_bantamkit_hooks`' read and its four caught classes; a `str` from the generated
  tiers is a `Path`, as the retired row made it; a caller's own object is handed on as given).
  No seam moves the recursion limit (J97-X, S1: `_hi_level`, which gave the interpreted frames
  between the shim's entry and the call back to the limit, and the shim's `_headroom` are gone).
  `_read_config` spells `json.loads` two frames shorter and `_dump_host_json` falls back to an
  iterative spelling of `json.dumps` (`_dumps_flat`) where the encoder meets the limit, so the
  command line reads and writes a file nested 988 deep on 3.12-3.14 and, on 3.11, as deep as
  2ea1bd8e did.
- The launcher: `ownCommand` -> `hi_own_command` (`this_command`), `ownHookCommand` ->
  `hi_own_hook_command` (`_own_hook_command`), `hookLine` -> `hi_hook_line` (`hook_command`),
  `claudeAdd` -> `hi_claude_add` (`_install_via_claude_cli`: D10).
- Texts and tests: `quoted` -> `hi_quoted` (`repr`), `commandLine` -> `hi_command_line`
  (`str.rstrip`; D15), `noServers` -> `hi_no_servers` (D1), `keepsEntry` -> `hi_keeps_entry` (D9),
  `sameEntry` -> `hi_same_entry` (`==`), `entryText` / `wantedText` -> `hi_entry_text` /
  `hi_wanted_text` (`json.dumps(sort_keys=True)`), `lift` -> `hi_lift`, `truthy` -> `hi_truthy`
  (`bool`).
- Node-only (ruled): `npminstall.ts` `keptPrefix` / `keptCli` -> `hi_kept_prefix` / `hi_kept_cli`
  (`installSelf` and the kept install are not reached from Python).
- Retired: `tiers.ts` `hasBantamkitHooks` (the row to the hand-written function), now that the
  module is compiled.

### `[[rebound]]` rows (J97-4)

Twenty-eight new rows (52 -> 80): twenty-seven `module = "hostinstall.ts"` (`HOSTS`, `ENTRY`,
`InstallError`, `config_key`, `entry_for`, `HOOK_EVENTS`, `HOOK_TIMEOUT`, `_EVENT_NAMES`,
`HookConsentUnavailable`, `HookDeclined`, `_consent_unavailable`, `HOOK_MARKER_KEY`,
`HOOK_MARKER_VALUE`, `_hook_entry`, `_is_legacy_ours`, `_is_exactly_ours`, `_is_our_hook`,
`_is_ours`, `_without_ours`, `_read_hooks`, `_planned_hooks`, `_hook_plan`, `_removal_plan`,
`_without_markers`, and the refusal builders `_refusal`, `_declined`, `_unavailable`) and
`storage/tiers.ts` `has_bantamkit_hooks`. The shim's `_resync` sets them on
the generated modules while a caller has rebound the name on `bantamkit.hostinstall`: a constant or
class as given (a tuple as the list the generated code iterates), a function through a bridge that
converts the tagged values to Python's and calls the caller's function as the hand-written call site
did. A compiled module builds a class it defines without reading its name, so a rebound refusal
class reaches the compiled code through its builder (`refusal` / `declined` / `unavailable`, which
build `InstallError` / `HookDeclined` / `HookConsentUnavailable`). `entry_for` is also set while nothing is rebound, to the generated one behind `list(args)` (the
hand-written `TypeError` sentence for `args` that is no iterable).

### Respellings of `hostinstall.ts` (Node's answer unchanged)

- Functions defined inside a loop are refused in the subset: `withoutMarkers` walks its table with
  loops over the new top-level `entryWithoutMarkers` / `hookWithoutMarker`, `hasBantamkitHooks`
  loops over events and entries, and `EVENT_NAMES` is built by a top-level `eventNames()` loop.
- A computed key in an object literal: `hookEntry` sets `hook[HOOK_MARKER_KEY]` after the literal.
- Each refusal is built by `refusal(message)`, `declined(message)` or `unavailable(message)`, a
  function that returns `new <Class>(message)`, so the class can be rebound under mypyc.
- The per-runtime calls are seam calls with the same arguments in the same order (`configPath`,
  `readConfig`, `backup`, `writeConfig`, `ownCommand`, ...); `PyDict` is exported for the seams.

Pinned by `runtime-py/tests/test_shim_rebinds_hostinstall.py` (42 rebindings against 82fc1f3c's
answers and the bytes left in a scratch HOME, on macOS where it was recorded, pure and compiled), `test_hostinstall_seams.py` (the `TypeError`
sentence, D15, the unknown host's `repr`, a `str` path, the depth), `test_hostinstall.py` and
`test_hostinstall_hooks.py` (unchanged), `--suite install` and `--suite hooks` (J97-1's pins
unchanged) and `--suite ts2py`.

## J97-5 (#316 G9: the self-update decision generated)

`runtime-ts/src/selfupdatecore.ts` is compiled in the G1-G9 call (`_generated/selfupdatecore.py`):
`updateDecide` (everything `--update` does once the index body is in hand: parse, record, compare,
route, the installer through a seam, the read-back, the report), `latestFromIndexPayload` and every
sentence. No emitter or runtime rule is new or changed; every other generated module recompiles
byte for byte. The async shell `runtime-ts/src/selfupdate.ts` (`fetchIndex`, the installer spawn,
`readInstalledVersion`, `upgradeCommand`, `update`, `runUpdate`) is not compiled (owner ruling
2026-12-02: async shells are not compiled), nor is the hand-written `fetch_index`, `run_installer`,
`installed_version` and `upgrade_command` of `bantamkit/selfupdate.py`. `updateDecide` reads its
three seam fields into locals before calling them: a call through an interface field is refused
(*unsupported builtin method*), as for every module before it.

### Adapters (J97-5)

Thirteen rows added (285 `[[adapter]]` rows -> 298), each with its `why`, all from
`runtime-ts/src/selfupdateseams.ts`, not compiled. Each Python half is the hand-written
`bantamkit/selfupdate.py` code, read from `bantamkit.selfupdate` at call time:

- `refusal` -> `su_refusal` (`UpdateRefused(message)`, the shim's own class), `fill` -> `su_fill`
  (`str.format`), `article` -> `su_article` (`_article`).
- Routes: `routeTemplate` -> `su_route_template` (`ROUTES.get`; the two runtimes' route texts
  differ by construction: pip and npm), `routeText` -> `su_route_text` (the Python fields:
  `source`, `distribution`, `latest`, `article`, `shape`; Python never builds the upgrade command
  on this path), `originShape` -> `su_origin_shape`.
- The index answer: `parseIndexText` -> `su_parse_index_text` (`stdlib312.json_loads`; `NaN` is
  JSON to CPython), `indexVersion` -> `su_index_version` (pip's report path,
  `install[0].metadata.version`, `str.strip`: U2; npm's is the top-level `version`, `trim()`).
- The record: `recordUpdate` -> `su_record_update` (`record_update`: the key, the entry, `now or`,
  key order, indent, trailing newline, `mkstemp` mode 0600 and the atomic replace; Node's own).
- The installer: `renderCommand` -> `su_render_command` (`shlex.join`), `printedOrNull` ->
  `su_printed_or_null` (`str.strip() or None`: U3), `exitedNonZero` -> `su_exited_non_zero`
  (`!= 0`, so `False` is success and `True` a failure as before), `joinLines` -> `su_join_lines`.

No seam moves the recursion limit (J97-X, S1: `_su_level` is gone). `su_parse_index_text` answers
`[False, None]` for a `RecursionError` as for a `ValueError` (the NOT_JSON refusal), and the
hand-written `record_update` writes nothing where its `json.dumps` raises one, as for a record it
cannot write.

### `[[rebound]]` rows (J97-5)

Three new rows (80 -> 83), `module = "selfupdatecore.ts"`: `latest_from_index_payload`,
`_version_order` and `_not_landed`. The shim's `_resync` sets them on the generated module while a
caller has rebound `latest_from_index_payload` or `compare_versions` on `bantamkit.selfupdate`
(the last two through bridges that call the caller's comparator with the hand-written `==`, `>`
and `!=` around it). The sentences and `PROGRAM` are synced constants; `ROUTES`, `UpdateRefused`,
`_article`, `record_update`, `upgrade_command`, `STAMP` and `DISTRIBUTION` are read by the adapter
halves at call time, so they need no row.

Pinned by `runtime-py/tests/test_shim_rebinds_selfupdate.py` (37 rebindings, 31 of which change an answer, against dfa1f2b3's
answers and the record left in a scratch HOME), `test_selfupdate_seams.py` (U2 / U3, the pip path
and `NaN`, the installer's unpacking and `code`, the refusal class, the depth), `test_selfupdate.py`
(its network gate's allow-lists gain the shim's names), `--suite updatecheck`, `--suite version`
and `--suite install` (J97-1's pins unchanged) and `--suite ts2py`.

## J97-P (#316 G9: the G9 perf residue)

No emitter or runtime rule is new or changed, and no `[[adapter]]` or `[[rebound]]` row is added
(298 and 83). Two rows change what their Python half does, behind the same TypeScript call:

- `readConfig` -> `hi_read_config` gains two optional arguments, `member` and `within`
  (`hostinstallseams.ts`; Node ignores them). `install` passes the host's server key and `ENTRY`,
  `installHooks` / `removeHooks` pass `hooks`. The Python half reads the file with `_read_config`
  as before and tags only that member (and, under it, only the `within` entry) as `PyValue`s; every
  other value is held as `json.loads` read it, `{"t": "held", "v": value}`, which no generated code
  reads (`_hi_document`). `writeConfig` -> `hi_write_config` hands a held value to `_write_config`
  as it is (`_hi_untagged`; held values sit only in the top-level dict and the focused member's
  dict). The shim's `_untag` copies a held value (`_untag(_tag(v))`), so a rebound `_read_hooks`
  is handed a copy, as before. When `_read_config` is rebound (the shim's `_READ_CONFIG` is not the
  reader), the whole answer is tagged, as before, so a reader answering values `json.loads` never
  builds fails where it failed.
- `probeSettings` -> `hi_probe_settings` gains `member`; `hasBantamkitHooks` passes `hooks`, and
  the read is `readConfig`'s.

Pinned by `runtime-py/tests/test_hostinstall_seams.py`
(`test_the_members_nothing_reads_are_written_back_as_read`: integers past 2^53, `1.0`, `-0.0`,
non-ASCII text and key order outside the member and beside the entry; red when a held value is
written as its tag), `test_shim_rebinds_hostinstall.py` (a rebound `_read_config` and
`_read_hooks`), `--suite install`, `--suite hooks`, and J97-4's sweeps (docs/porting.md, *G9 as
it stands*, J97-P).

`mcpreport.ts` is respelled, behaviour-neutral, in four places the generated Python paid for:
`escapeAscii` answers a text whose code units are all printable ASCII by one regex test
(`/^[\x20-\x7e]*$/`, lowered by the existing regex rules) and `text + ''` (a plain string, as the
walk built; `test_mcpreport_seams.py::test_escape_ascii_hands_back_a_plain_string`, red with the
`+ ''` dropped); `pairCalls` and `render` read each record field once; `join` sorts a group only
when it holds more than one value. Node's answers are unchanged (`npm test`, `--suite mcpreport`).

## J103-A3 (#316: one fixed JSON depth, F11, P6, U7 / D16)

No emitter or runtime rule is new or changed. Two `[[adapter]]` rows are added (298 -> 300), over a
new source that is not compiled, `runtime-ts/src/jsondepth.ts` (no imports, so `updatecheck.ts`,
which may reach no writer, imports it):

- `PARSE_JSON_DEPTH` -> `PARSE_JSON_DEPTH` (`kind = "constant"`): the `parseJson` adapter's own
  `_PARSE_JSON_DEPTH` (512, J89-5e), now public under that name too. Node's `pyjson.parseJson`
  stops at the same depth: `jsonTooDeep`, a port of the adapter's `_json_too_deep` (the 513th
  opener counts only when the text before it is a well-formed prefix wanting a value there), runs
  before the descent and throws the RangeError `Maximum call stack size exceeded`, so the
  descent's own frames are unchanged (a counter inside them cost Node's warm stack 6,904 -> 4,438
  levels for `parseJsonHostDepth`, measured, and was dropped), and the `parseJson` row's answer
  past 512 is now Node's as well. `parseJsonHostDepth` and `rawDecode` keep the host's depth.
- `nestedDeeperThan` -> `nested_deeper_than` (`kind = "function"`): hostinstall's D12 bracket scan
  outside strings, shared; the Python half counts `[` and `{` with `str.count` first and walks only
  when there are more than `limit`. The generated `shiftwork` (`readValid`: the checkpoint,
  `CHECKPOINT_TOO_DEEP`), `updatecheck` (`loadRecord`: the record is `unreadable`) and
  `selfupdatecore` (`latestFromIndexPayload`: NOT_JSON) call it with `PARSE_JSON_DEPTH` before any
  parser recurses, so their answers no longer move with the CPython version, the compiled build
  (D16) or Node's stack.

`updateseams.ts` loses `RECORD_DEPTH_LIMIT` (9,997) and its local scan; `uc_parse_record_text`
loses the depth check and its `_uc_nested_deeper_than` (the `RecursionError` handler stays). The
hand-written Node callers of `parseJson` that are not ports of a bounded read (`client.ts`,
`contract.ts` `schemaError`, `hostinstallseams.ts`, `mcpreportseams.ts`, `mcp/pyargs.ts`,
`mcp/transport.ts`, `mcp/server.ts`) read through `parseJsonHostDepth`, so their answers do not
move.

## J103-A4 (#316: J102-A's docread and repomap leftovers, U1-U3, U5, U6)

No emitter or runtime rule is new or changed. The `[[adapter]]` rows stay at 300: one is added and
one retired.

- `isMimeHeaderUnparsable` -> `doc_is_mime_header_unparsable` (`kind = "function"`, docseams.ts):
  whether an error is the `IndexError` `email`'s header parser lets out of `mimeLeaves` (U6 (c));
  `extractMhtml` restates it as the reader's refusal. The Python half is `isinstance(err,
  IndexError)`; `doc_mime_leaves` raises it as `DocMimeHeaderIndexError` (a `_JsError` that is
  still an `IndexError`, its context the library's), because a compiled `catch` hands back only a
  JS error (`_js_catch`).
- `pyJoinKeepingTrailingSep` -> `py_join_keeping_trailing_sep` (memory/pyfs.ts) is retired (U2):
  `repomap.ts` joins a `files` entry with `pyJoin`, as `PurePath` does, and the generated
  `repomap.py` imports `py_join` alone.

Changed Python halves (rows kept): `doc_rels_member_of` and `doc_posix_dirname` are Node's path
functions on every name (U6 (d), one member-path rule), and `doc_parse_xml` decodes the EUC-JP,
GBK and Big5 labels before expat (`_DOC_CJK_CODECS`, U1). Node halves changed in docseams.ts, which
is not compiled: the MIME type and boundary off the rendered header (U6 (a), (b)), expat's
default-handler chunk (U6 (e), `expatChunkCheck`), `pyInt` a BigInt past 2**53, expat's words for
a reserved PI target and the quoted `KeyError` text (U5). The generated `docread.py` gains
`_mime_leaves_of` and a `bigint` branch for `numFmtId`; `runtime-py/src/bantamkit/repomap.py` loses
`_refuse_nul_root` (U3).

## J103-C1 rules (owner ruling R1, 2026-12-11: `async` / `await` by erasure)

No module of bantamkit's compile set uses `async` yet (jobs G and H move `client.ts` and the four
async halves), so no generated byte changes: the five regenerate commands rewrite `_generated/`
byte-identically, and the full regenerate's compile time is unchanged (best of 7, interleaved,
one machine: 2.929 s before, 2.953 s after; the before runs alone spread 2.929-3.068 s). The
contract is SUBSET.md, *Async functions*. **6 new rules (lowerings and the check) and 11 refusal
sentences (6 new; 3 that split the old blanket `async function` / `await` refusals; `for await`
kept; `generator or async method` now `generator method`); 1 host-file field; no runtime name, no
adapter row of bantamkit's.** The cross-module half needs `lib.rs`: as J89-4a's `generators`, each
module's async functions (`ModuleExports::asyncs`) and every module's async members and Promise
function aliases (`ModuleCtx::async_members`, `promise_fns`) reach the importing modules.

Pinned by `tests/async_erasure.rs`. `accepted_forms_answer_like_node` runs
`tests/fixtures/async_erasure/main.ts` (with `lib.ts` compiled in the same call and the
`fetchValue` Promise adapter, `io.ts` on Node and `adapters.py` in Python) on Node v26.13.0 and on
the generated Python under `TS2PY_PYTHON` (3.12.13) and compares all they print: every result, the
order of every effect (one shared log of 92 entries) and the message of the exception that
escapes. `refused_forms_are_named` checks each sentence on 28 sources. Red: against 5dd8f340's
compiler every test fails (the host file's `promise` field is unknown; before it, every `async`
was refused); with only the check of C1-3 switched off in a scratch copy, 10 of the refused
sources compile (the spike's cross-module probe `work(1); new Svc().chat(2);` among them: on Node
it logs `work start 1,after floating work,chat 2,...,work end 1,chat end 2,...`, in Python
`work start 1,work end 1,after floating work,...`).

| # | Rule | Status | Pinned by (`tests/async_erasure.rs`) |
|---|---|---|---|
| C1-1 | `async function f(...)` (module level) -> `def f(...)`; an async method, instance or static -> a plain method / `@staticmethod` | new | accepted (`twice`, `viaTry`, `Svc.chat`, `Svc.make`, `Runner.step`) |
| C1-2 | `await e` -> `e` (the operand's lowering and facts) | new | accepted (try / catch / finally, loop and `while` test, `if` test and `?:`, template literal, `Math.max` arguments, `return await` inside `try`, `this.step`, the adapter) |
| C1-3 | an async call must be the operand of `await` (SUBSET.md, *Async functions*: own and imported async functions, `promise = true` adapters, Promise-callable bindings and aliases, async members by name) | new | refused (11 sources), accepted (every awaited form) |
| C1-4 | `ModuleExports::asyncs` and `ModuleCtx::async_members` / `promise_fns` (`lib.rs`): an imported async function, an imported class's async method, another module's Promise alias | new | accepted (`crossModule`), refused (the spike's probe) |
| C1-5 | `promise = true` on an `[[adapter]]` row of kind function (`host.rs`, `Adapter::promise`) | new | accepted (`fetchValue`), `a_promise_row_needs_a_function` |
| C1-6 | a binding annotated with a function type answering a `Promise` (directly, in a union, or through an alias, `types::returns_promise`) may be passed on; a call through it is async (C1-3) | new | accepted (`askBoth`'s `sample`, `Relay.send`), refused (`s('q')`) |
| C1-7 | refused: an unawaited async call | new refusal | 11 sources |
| C1-8 | refused: an async function named as a value; an async member read as a value or destructured | new refusals | 5 sources |
| C1-9 | refused: `Promise` (new, static call, the name); `.then` / `.catch` / `.finally` | new refusals | 6 sources |
| C1-10 | refused: a `Promise` / `PromiseLike`-typed binding (`types::is_promise`) | new refusal (was `async function` + `await`) | `refusals.rs` `async_and_await`, 1 source |
| C1-11 | refused: async arrow function; `async function*`; `await` at module level | reworded (was `async function`) | 4 sources |
| C1-12 | refused: `for await`; a generator method (the sentence no longer says "or async") | kept | 1 source |

Not covered here (jobs G and H): adding `client.ts` / `skilldraft.ts` to the compile set, and its
refusals. J103-CX corrects the count (review F3): 26 refusals, of which 6 are async-related
(`client.ts:188:18`, `:188:44`, `:195:12`; `skilldraft.ts:53:9`, `:89:11`, `:89:41`), plus the two
`options.ask` below. A finding for job G: with those two files in the call,
`hostinstall.ts:684,753` (`options.ask`) is refused. The sentence printed is the async-member one
(`async member read as a value ...: options.ask`), because the drafters' `ask` joins the by-name
async-member set. The global method-name set (`scan_module`) would refuse it next
(`method .ask read as a value`). See CX-8.

## J103-CX rules (the review of job C, J103-CR: the holes in "every async call is awaited")

The review found source forms that compiled with an async call nobody awaited, so Node and the
generated Python logged effects in a different order (F1, seven forms), and an adapter row that
could leave out `promise = true` unchecked (F2). Each form below is now refused by name, and
`refused_forms_are_named` holds it; each was compiled by 3b910681's compiler (red, checked one
source at a time through the CLI). No generated byte changes: the five regenerate commands rewrite
`_generated/` byte-identically (59 files compared, 0 differing).

| # | Rule | Status | Pinned by (`tests/async_erasure.rs`) |
|---|---|---|---|
| CX-1 | a Promise-callable binding (`Lowerer::async_locals`) read as a value is refused unless the read is a `null` / `undefined` comparison or a truth test (`if`, `while`, `for`, `!`, `?:`), the initializer or assigned value of a binding or member itself Promise-callable, or the argument for a parameter annotated Promise-callable (`allow_async_read`) | new refusal | refused (`const g = fn`, `let g = fn`, `[fn]`, `call(fn)` with an unannotated callback); accepted (`askBoth`: `sample === null`, `!sample`, `sample ? :`, `const g: Sampler = sample`, `viaParam(sample, ...)`, `new Relay(sample)`) |
| CX-2 | `ModuleCtx::promise_params` (`lib.rs`, `lower::promise_params`): per module-level function and class constructor of the call, by name, which parameters are annotated Promise-callable; two modules' same name keep only the parameters both annotate so | new | accepted (`viaParam`, `new Relay`) |
| CX-3 | a generic alias of a Promise-answering function type is one too (`type AF<T> = (x: T) => Promise<T>`, used as `AF<number>`; `types::returns_promise` no longer requires no type arguments) | changed | refused (`fn(1)` with `fn: AF<number>`; `o.start()` with `start: Fn<void>`) |
| CX-4 | async members are collected from every object type a module-level declaration writes, at any depth (`types::promise_members`): aliases, interfaces, class members' types, functions' and module-level arrows' parameters and returns, module-level variables' annotations | changed | refused (`o.start()` with `o: { start(): Promise<void> }`; `o.inner[0].start()`) |
| CX-5 | an object type written inside a body, on a binding or in a cast, with a Promise member no module-level declaration names (`check_inline_async`) | new refusal | refused (a `const` annotation, an `as` cast) |
| CX-6 | each function row of the host whose module can be read says `promise = true` exactly when that export is `async`, declares a `Promise` return or is a `const` of a Promise-answering function type (`lib.rs` `check_promise_rows`, `lower::export_answers_promise`); bantamkit's 223 such rows all agree (a scratch copy with one row flipped is refused at `pyfs.ts:1800:17`) | new refusals (2 sentences) | `a_function_row_says_promise_exactly_when_its_export_answers_one` (CLI, both directions) |
| CX-7 | an async member may be read in a `null` / `undefined` comparison or a truth test, as a Promise-callable binding may (review F4: `skilldraft.ts:53`'s `if (this.send === null)`) | changed (a refusal narrowed) | accepted (`Maybe.relay`: `this.send === null \|\| !this.send`; red: 3b910681 and e78cf2fa refuse `main.ts:123:9` and `:123:32`) |
| CX-8 | LANDED (J103-H1; review F6). A member that the receiver's declared type (an interface, object-type alias or literal on the binding) makes a property holding a function that answers a primitive (`boolean` / `number` / `string` / `bigint`, alone or with `null` / `undefined`; TypeScript lets no async callable stand there) is held to neither the async-member set nor, unless a builtin, compiled class or adapter class has a sync method so named, the method-name set (`Lowerer::declared_sync`, `types::sync_props`, `ModuleCtx::sync_methods`). It is what lets `hostinstall.ts:684:15` and `:753:15` (`options.ask ?? null`, `HookOptions.ask: (() => boolean) \| null`) compile in the same call as `skilldraftcore.ts`'s async `Drafter.ask`. Landed from the CX build (`.shiftwork/briefs-job103/J103-CX-f6-receiver-typed-refinement.patch`, applied with `git apply --3way` at e1f80c59, then rustfmt): 133 inserted and 9 removed Rust lines over `lib.rs`, `lower.rs` and `types.rs` (109 inserted without comments and blanks). The five regenerate commands rewrite `_generated/` byte-identically; `cargo test --release` 105 passed (103 before, plus the two tests named here). Red: against e1f80c59's compiler the accepted test is refused at `src/opts.ts:7:15` (`async member read as a value ...: options.ask`); with `declared_sync` forced true (a scratch mirror) all 9 sources of the two refusal tests compile | landed | `a_declared_sync_property_beside_an_async_member_answers_like_node` (two modules, one call, Node against the generated Python, 3 runs agree), `an_undeclared_receiver_is_still_held_to_the_async_member_set` (`Record<string, unknown>`, a property answering `unknown`, a compiled class's async method: refused) |

## J103-D2 (#316 G11): `experiment.ts` generated; CPython's `KeyError` and `TypeError` as adapters

`runtime-ts/src/experiment.ts` is compiled in the G1-G9 call (`_generated/experiment.py`), the call
`shiftworkcore.ts` and `shiftwork.ts` are compiled in, so their imports of it resolve there and the
five rows that held `bantamkit.experiment`'s hand-written functions are deleted, not retargeted:
`fullSha` -> `full_sha`, `scoreValue` -> `score_value`, `rank` -> `experiment_rank`, `spent` ->
`experiment_spent`, `CANDIDATE_DIMENSIONS` (the J93-3 and J93-4 rows above). No other compile set
imports `experiment.ts` (the ts2py-bantamkit tests compile none of its importers). The member
audit's `experiment_rank` dict row goes with them (`lib/adaptermembers.mjs`, `ref/ts2py_ref.py`).
`bantamkit/experiment.py` is a shim over the generated module that keeps the public names and their
Python types (a score a `float`, a spend an `int` with an int past 2**53 handed over as the exact
BigInt the TypeScript sums, `CANDIDATE_DIMENSIONS` a tuple).

Two rows are added (`pysem.ts`, `kind = "error-class"`), for X1 (`rank` answers as CPython's
`sorted(entries, key=...)`): `PyKeyError` -> `PyKeyError`, a `KeyError` with JS's Error face
(`str()` the key's repr, `args` the key, `__name__` `KeyError`), and `PyTypeError` ->
`PyTypeError`, a `TypeError` with the sentence given (`__name__` `TypeError`), as `_PyResolveValueError`
and `DocZipKeyError` give a builtin class a JS face. `[[adapter]]` rows 300 -> 297. No emitter or
runtime rule is new or changed; `errors.ts` is NOT compiled (J103-D2 stopped on it: the generated
class constructs as JS's `Error`, one message stringified, which moves `bantamkit.client.BantamError`'s
`args`, `repr` and, for a non-string message, `str` from CPython's; its row stays as it was).

Measured: `--suite validate` (J99-1's `rank` specs, X1 enforced: an entry without `score` or `id`,
a numeric id, a list or null entry, a str id tied with an int id), `--suite shiftwork`
(experimentation), and J103-D2's sweep (3,165 calls: J99-1's experiment specs, 2,000 random entry
lists, 300 sha forms and score strings, 500 random ledgers), pure Python against Node, base against
new: Node moved on the 679 X1 inputs only, Python's value, class name, `str()` and `repr()` on none.

## J103-D3 (#316 G11): `assets.ts` generated; the package's own directory as two adapter rows

`runtime-ts/src/assets.ts` is compiled in the G1-G9 call (`_generated/assets.py`), so every
generated importer of it (`component`, `pricing`, `replynative`, `shiftwork`) resolves `from
.assets import ...` there, and the six rows that held `bantamkit.assets`'s hand-written loaders are
deleted, not retargeted: `assetsRoot`, `loadSkill`, `loadSchema`, `loadToolAsset`, `AssetNotFound`
and `loadLang`. `assets.ts` reads the pack through the shims Python already answers for: `pyJoin`
(`str(PurePath(...))`), `pyExists` (`Path.exists()`), `pyReadText` (text mode, UTF-8) and
`parseJsonHostDepth` (`json.loads`, no depth limit of its own); `loadTool` reads each key through
`PyKeyError` / `PyTypeError` with CPython's subscript sentences.

The one thing that cannot be one source is where the installed package's own files are: Node reads
`import.meta.url`, Python `__file__`, and each registry installs its own package. That half is
`runtime-ts/src/assetsseams.ts`, NOT compiled, and two rows (FORCED): `packagedAssetsDir` ->
`packaged_assets_dir` (the pack shipped inside the package) and `repoAssetsDir` ->
`repo_assets_dir` (the checkout's `assets/`, two levels above the realpath of the package), each
`contract = "str"`. `parse_json_host_depth`'s adapter now keeps CPython's exception on the wrapper
(`python_error`), as `py_read_text`'s does, so `bantamkit/assets.py` (the shim: `Path`, `Tool`, the
`_JsBigInt` lowered to `int`) re-raises `json.JSONDecodeError` / `UnicodeDecodeError` as 0.40 did.
`[[adapter]]` rows 297 -> 293. No emitter or runtime rule is new or changed; one regex is outside
the subset (`/[/\\:\0]/`), so the bare-name check spells it as `[...'/\\:\u0000'].some(...)`.

Measured: `--suite validate` (J99-1's loader specs, A1 and A2 enforced, A3 enforced but the class
name of a malformed asset and the 100,000-deep case; new specs: four override spellings through
every loader, a manifest without `parameters`, a str / null / 2.0 document, the infinities, ints at
and past 2**53; the root's type ruled, Q3b) and J103-D3's sweep (4,061 calls: J99-1's loader pack,
the shipped pack, 300 JSON bodies, 500 `BANTAMKIT_ASSETS` spellings with symlinks), pure Python and
Node, base against new: Python's value, class name, `str()`, `repr()` and `args` moved on none (the
class hierarchy only, CHANGELOG *Changed (Python)* 221); Node moved on A1-A3 inputs only.

## J103-D4 (#316 G11): `contractdoc.ts` generated; `resolveImplicitTag` as an adapter row

The pack's YAML subset reader and `loadContract` moved out of `contract.ts` (not compiled yet: its
`schemaError` needs `pyjsonschema`, J103-D6) into `runtime-ts/src/contractdoc.ts`, compiled in the
G1-G9 call (`_generated/contractdoc.py`); `contract.ts` re-exports every name, and
`bantamkit/contract.py`'s `load_contract` calls the compiled loader. It reads through `assets.ts`
(same call), `pyJoin` / `pyExists` / `pyReadText` (rows of their own) and one NEW row:
`resolveImplicitTag` (`memory/pyyaml.ts`) -> `resolve_implicit_tag`, the function the #315 codec call
compiles into `_generated/pyyaml.py`, imported lazily (as `extraOf` is from `_generated/factfile.py`):
the reader asks it whether a plain value resolves to a string. `[[adapter]]` rows 293 -> 294. No
emitter or runtime rule is new or changed. Five constructs of the hand-written reader are outside
the subset and are spelled inside it: `\s` inside a class (rule G3-25) is a separate `/^\s/` test;
`RegExpExecArray.index` is replaced by a per-line search; `Array.from(s).length` by a for-of count;
an integer-like object key (`{'0': ...}`) by a `Map`; `Number.parseInt` by `parseInt`.

Measured: `--suite validate` (C1-C5 enforced: J99-1's 44 contract packs and 11 templates, 26 new
packs and 2 new names; the shipped asset read by `yaml.safe_load` as a witness) and J103-D4's sweep
(9,332 calls per runtime: `load_contract`, `parse_error_message` and `schema_retry_feedback` over
3,106 packs, 13 names, `REQUIRED_KEYS`): pure Python and Node answer the same on every
`load_contract` call; the 10 calls still apart are `parse_error_message` over C6's templates
(J103-D5).

## J103-D5 (#316 G11): `contractrender.ts` generated; Python's builtins as 14 `cr_*` adapter rows

The renderers moved out of `contract.ts` into `runtime-ts/src/contractrender.ts`, compiled in the
G1-G9 call (`_generated/contractrender.py`); `contract.ts` re-exports every name and
`bantamkit/contract.py` binds each renderer to the generated function. The renderers take Python
records (`dict` reads that raise `KeyError`, `int()`, `str.join`, a three-way unpack, `hash()` of
a dict key), which compiled code would read with JS semantics (`_js_get` answers `undefined`), so
every such operation is a call into `runtime-ts/src/contractseams.ts`, a module that is NOT
compiled: 14 NEW rows, `pyStr` -> `cr_str`, `pyBool`, `pyIter`, `pyLen`, `pyItem`, `pyGet`,
`pyHashable`, `pyAdd`, `pySub`, `pyEq`, `pyInt`, `pyStrJoin`, `pyUnpack3`, `pyJsonDumps` (each
`cr_<name>`; the Python half is the builtin, the Node half its port with CPython's sentence).
`[[adapter]]` rows 294 -> 308. No emitter or runtime rule is new or changed. Two constructs are
spelled inside the subset: `Array.prototype.findIndex` / `splice` (unsupported) by a loop over
parallel `keys` / `values` / `alive` arrays (a text key through a `Map`), and `Map.clear`
(unsupported) by a size limit on the parsed-template cache.

Measured: `--suite validate` (C6-C8 enforced, 66 new specs: 32 pins changed, 0 gone) and J103-D5's
sweep (36,904 calls per runtime over 18 renderers, 302 packs): pure Python, compiled Python and
Node answer the same on every call but the forced ones (a JS double: `2.0`, an int past 2**53, a
JS object's integer-like keys first).

## J103-D6 (#316 G11): `schemacheck.ts` and `contract.ts` generated; the engine stays an adapter

The caller-schema half of the validator moved out of `pyjsonschema.ts` into
`runtime-ts/src/schemacheck.ts` (the dialect and `pyUrlNormalize`, `pyEqual`, the one-resource and
pattern pre-scans, `checkSchema` and its tables, every sentence), compiled in the G1-G9 call with
`contract.ts` (`extractJson`, `schemaError`): `_generated/schemacheck.py`, `_generated/contract.py`
(60 sources). `pyjsonschema.ts` keeps the engine (`iterErrors`, `bestMatch`, the pattern
translator, the `vm` budget) and is NOT compiled: the engine is per runtime (FORCED), reached
through NEW rows `schemaFailure` -> `schema_failure` (`jsonschema` under the chosen dialect, the
child-process budget) and `pyRePatternError` / `pyRePatternUnsupported` (`re`'s own refusal and
tree walk). Also NEW: `PyJsonSchemaRefusal` (error class), `rawDecode` -> `raw_decode` and, in
`contractseams.ts`, `PyBuiltinValueError` (error class: a `_JsError` that is also the builtin
`ValueError`, named `ValueError`) and `pyJsonLoads` -> `cr_json_loads`. RETIRED: adapter 154
`schemaError`. `[[adapter]]` rows 308 -> 314. `check_schema` (the row `shiftwork.ts` calls) runs
the generated check, then `jsonschema`'s metaschema as before, so a shape only the metaschema
refuses is still skipped by the accounting check.

No emitter or runtime rule is new or changed. Three constructs are spelled inside the subset: a
generator (`yield*`, unsupported) by an array collector (`collectSubschemas`); the fence regex
(`/```(?:json)?\s*([\s\S]*?)```/`, a lazy `[\s\S]`, unsupported) by `indexOf` over the text,
which is Python's `_unfenced` statement for statement; and a builtin `ValueError` raised inside a
compiled `try` (which `_js_catch` re-raises when it is not a `_JsError`) by `cr_json_loads` /
`raw_decode` wrapping it in `PyBuiltinValueError`, the original kept as `python_error`.

Measured: `--suite validate` (F18 enforced: 50 + 32 word cases; C10 enforced) and J103-D6's sweep
(12,273 calls per runtime: `schema_error` over 6,183 (schema, output) pairs, `extract_json` over
1,042 texts, `check_schema` over 5,048 schemas): base against new, Python moved only on the F18
inputs (and the non-ASCII quoting of row 229), Node only on C10, the `bad inline flags` wording,
a fence followed by U+FEFF and the internal `checkSchema` called alone, which no longer runs the
pattern pre-scan (`prepareSchema` does, before it, in `validate` and `schemaError`).


## J103-D7 (#316 G11: the G11 perf residue)

No emitter rule is new or changed. Eleven runtime helpers gain a first test that answers at once
what the helper's general path answers for the same arguments (each commented `J103-D7` in
`python/ts2py/runtime.py`): `_js_truthy` (a float), `_js_is_number` (an exact `int` or `float`),
`_js_add` (two BigInts), `_js_less` and `_js_ge` (a float against a float or a safe int, either
order; NaN is `None` / false), `_js_m_indexOf` (an ASCII `str` and a `str` needle, the position
absent or an int, clamped into [0, length]), `_js_mul` (a float and a safe int, either order),
`_js_number` (a non-empty ASCII string of `[0-9.eE+-]` that `float()` reads: Python's float
grammar over those characters is `_JS_DECIMAL`'s finite branch), `_js_bigint` (a safe int),
`_js_number_is_finite` (a float, a safe int) and `_js_trunc` (a safe int is itself; a float skips
`_js_math_arg`). Pinned by `tests/j103_d7.rs`: the shipped runtime against the same runtime with
the eleven taken out, 139,402 calls over seeded and edge values, answer and type, raise and
message; one mutant per fast path goes red.

Three `[[adapter]]` rows are added (314 -> 317), each with both halves:

- `parseJsonPlainHostDepth` -> `parse_json_plain_host_depth` (`pyjson.ts`): a JSON text as plain
  data in one call, what `plainValue(parseJsonHostDepth(s))` answers (the asset loaders' read
  until J103-D7, which built the tagged tree and walked it back). Python: `json.loads` (the
  16-digit-run check of `parse_json_js`; an int past 2**53 a `_JsBigInt`), its `JSONDecodeError`
  as `PyJSONDecodeError`. Node: `JSON.parse` when the text holds no 16-digit run, no int `-0` and
  nests at most 256 deep (`JSON.parse` reads past any depth, CPython does not), else the tagged
  read. `assets.ts` reads every asset through it (`decodeAsset`); `loadTool`'s three keys are read
  over the plain value (`pyItem`). Pinned by `runtime-ts/test/pyjson-plain.test.mjs` (each guard
  red when disabled) and J103-D3's sweep (4,061 calls).
- `jsonDocument` -> `cr_json_document` and `documentFailure` -> `cr_document_failure`
  (`contractseams.ts`): a decoded output held for the JSON Schema engine alone, a `JsonDocument`
  (Node `{tagged}`, the port's input; Python the untagged value, `jsonschema`'s input), and the
  `schemaFailure` row over one. `pyJsonLoads` -> `cr_json_loads` answers a `JsonDocument` (its
  Python half no longer tags the value the engine untagged again). `schemaError` reads its output
  through them; no compiled code reads into a `JsonDocument`.

`experiment.ts` is respelled, behaviour-neutral: `rank`'s comparator is one `||` chain of a
difference and `cmpCodepoint` (`_js_sort_lex`, a key sort); `spent` reads `record.event` once.
`contractrender.ts`'s `fillTemplate` iterates the pieces with a for-of and a flag (a Python `for`;
the counted loop over a value read out of a Map was the general lowering). `contract.ts` splits
`extractJsonSource` out of `extractJson` (the text it decodes); the Python `extract_json` decodes
that text with CPython's `raw_decode` (the `rawDecode` row's Python half) and hands back the value
it builds. Measured by J103-D2's, D3's, D5's and D6's sweeps: 0 calls moved, pure, compiled and
Node.

## J103-U (job U)

| id | rule | kind | pinned by |
|---|---|---|---|
| U1-1 | `_PyResolveRuntimeError` / `_PyResolveValueError` (adapters, `__module__ = "builtins"`) reduce to the builtin they stand for, with the same `args` (J103-DX's `PyKeyError` pattern); every bantamkit class whose `__module__` says `builtins` and is not that builtin round-trips through `pickle` (5 at 6d3e2252) | changed (adapter) | `runtime-py/tests/test_builtin_faced_pickle.py` (enumerating; red on 6d3e2252: 2 failed) |
| U1-2 | the crossing rule (SUBSET.md *Values*, "a hand-written Python object"): a hand-written Python object reaches compiled code only as a value of the subset, converted by its shim; the runtime guard: `_js_get`'s last branch raises `ts2py: reading 'k' of a <type> (a Python object that is not a value of the subset) is outside the subset` unless the receiver is a `bool` / `int` / `float`, `_JsBigInt`, `re.Pattern`, `_JsGlobalRegExp`, `_JsMap` / `_JsSet`, `_JsPrototype` or callable (`_js_is_subset_leaf`); `_js_in`'s last branch raises `ts2py: 'k' in a <type> (...) is outside the subset` for a receiver that is neither such a leaf nor a `str` (which keep JS's `Cannot use 'in' operator` TypeError). Neither is taken by `_js_catch`. No emitter change. Measured first (scratch mirror, the branch instrumented, `--suite ts2py`, `skill-draft`, `skill-install`, `validate`, `llm-client`, `shiftwork`, `store` and pytest over `runtime-py tools`): the `_js_get` branch was reached by `int` and `bool` only (1 call each), the `_js_in` branch by nothing | new refusals (2 sentences) | `tests/j103_u1.rs` (a dataclass and a plain instance: 5 keys refused, not caught; 13 leaves answer `undefined` as Node does; red against 6d3e2252's runtime: `ANSWERED undefined` for `Message.role`), `runtime-py/tests/test_ts2py_python_object_guard.py` (pure and compiled; red on 6d3e2252: 10 failed). AMENDED J103-UX (review F4): "callable" and the regexes answered `undefined` for every key, but JS answers a function's `name` / `length` / `prototype` / `call` / `apply` / `bind` / `caller` / `arguments` and a regex's `source` / `flags` / `global` / `ignoreCase` / `multiline` / `sticky` / `unicode` / `unicodeSets` / `dotAll` / `hasIndices` / `lastIndex`: those keys are refused now (row UX-5); any other key stays `undefined`, as in JS |
| U2-1 | `if (typeof x === 'number') N [else O]`, `if (typeof x !== 'number') O else N`, and `if (typeof x !== 'number') <leaves>` followed by the rest `N` of its block (`<leaves>`: ends in `return`, `throw`, `continue` or `break`; not directly in a `switch` case), `x` a local binding nothing assigns (`narrowable`) not already proven `int` or `f64`: `N` is lowered three times, `if type(x) is int and -9007199254740992 <= x <= 9007199254740992:` (`x`: `int`), `elif type(x) is float:` (`x`: `f64`), `elif _js_is_number(x):` (as before), then `O`. Each test implies `_js_is_number(x)` and a bool fails the first, so exactly the values the guard admits run `N`. A refusal in the first two copies is the third's (recorded once). Kept as before: a guard inside `&&` / `\|\|` or an expression, in an `else if`, and a region of more than 40 statements (nested statements counted; the code-size guard). Compile set at J103-U2: 30 `typeof ... 'number'` tests in the 66 modules, 2 in the split position, both split (`experiment.ts:121`, `:199`, the latter in `spent` and `_spent__typed`), 0 kept by the size guard | new emitter rule | `tests/j103_u2.rs` (six split forms beside twins guarded by a call: 6 x 841 pairs over J103-D9's 26 values plus an int subclass, a float subclass and an `IntEnum` member, 0 differ, answer and type, pure and (scratch mypyc build) compiled; Node over the 26-value grid: 7,436 answers equal; red on ef84ee26: the split and size-guard tests fail; mutants in a scratch rsync mirror, each red on the grid test: the int test admitting 2**60, `isinstance` for either test, the `int` rules under `f64`, `Math.trunc` and `BigInt` inline under `f64`) |
| U2-2 | under the facts the split proves: `Number.isFinite(x)` is `True` (`int`, `x` pure) or `_js_math.isfinite(x)` (`f64`); `Number.isInteger(x)` is `True` (`int`, pure); `Math.trunc(x)` is `x` (`int`); `BigInt(x)` is `_JsBigInt(x)` (`int`) or `_js_bigint(x)` (any proven number), `big` either way. Each is the helper's own first answer for that type (J103-D7's fast paths); `f64` keeps `_js_trunc`, `_js_bigint` and `_js_number_is_integer` (-0, the int-when-exact spelling, the RangeError). The rules read facts wherever they hold: `BigInt(<a module const int>)` became `_JsBigInt(...)` in `queries.py` (`_doc_of_bytes`, `write_entries`, `_write_entries__typed`) and `retention.py` (`_prune_ledgers`, `_archive_jobs`) | new fast paths | `tests/j103_u2.rs` (as U2-1) |
| U2-3 | the facts `big` (`type(v) is _JsBigInt`: a BigInt literal, `BigInt(<number>)`, `+` of two `bigint` values) and `bigint` (`isinstance(v, _JsBigInt)`: `typeof x === 'bigint'`, a narrowing), met through J87's fixpoint like every fact, so `let sum = 0n; ... sum += <bigint>` keeps `sum` `big`; `a + b`, both `big`: `_JsBigInt(a.value + b.value)` (`_js_add`'s J103-D7 branch inline; `.value` of `_JsBigInt(<name or integer literal>)` is that operand); one only `bigint` (a subclass may reach it): `_js_add`, the result `big` | new fact (J103-D9 design (b)) | `tests/j103_u2.rs` (`sum_split` / `sum_general` over the grid; `mixedAdd`: `1n + y` keeps `_js_add`; mutant "inline with only the left side `big`" red: `raise:AttributeError` where Node answers) |
| U2-4 | the consequent of an `else if` is narrowed by that test (`narrow_on(test, true)`), as an `if`'s consequent was; the final `else` is not (needed by U2-3: `else if (typeof value === 'bigint' && value >= 0n) sum += value`). Also moved, each under its own `else if` test: `factfile.py` `_well_formed_meta` (a list: `for x in v`), `hookadapter.py` `_index_budget_from_args`, `_store_from_args` (a `str`: `_js_str_slice`), `pyyaml.py` `_emit_node` / `_emit_node__typed` (a list: `len(items) == 0`), `schemacheck.py` `check_schema` (a `str` key: no `_js_str`) | changed narrowing | `tests/j103_u2.rs` (`elif_split` / `elif_general`; mutant "the narrowing leaks into the final `else`" red); J103-D2..D6 sweeps: 65,735 calls a runtime, 0 differ |
| U3-1 | the fact `dict` (`type(v) is dict`): an object literal (every display `{...}`, a spread too); narrowed by U3-2's split; kept by a `const y = x` alias of a proven `x` (narrowed like `x`); met through J87's fixpoint like every fact, so a function every return of which is a literal answers a `dict`. `o.k` and `o["k"]` (a string literal key) of a proven `dict`, `k` not one of `_JS_OBJECT_PROTO_NAMES`' 12 names: `(o["k"] if "k" in o else _JS_UNDEFINED)` (`o` a name), `<o>.get("k", _JS_UNDEFINED)` (any other receiver, evaluated once): `_js_get`'s own first branch for (`dict`, `str`) inline. A name `Object.prototype` holds keeps `_js_get` (it raises when the dict does not hold the name). The `in` spelling for a name is J103-U3's: under mypyc it measured 9.0 ns a read against `.get`'s 14.6 and `_js_get`'s 16.2 (pure 16.0 / 15.3 / 51.7) | new fact, new emitter rule (J103-D9 design (c)) | `tests/j103_u3.rs` (`read_*`, `rest_*`, `loop_*`, `proto_*` beside twins whose guard is a call; mutant "a proto name read fast" red on the grid); `tests/types.rs` `data_field_named_like_a_method_reads_as_data_where_declared` (three receivers bound to literals now read inline, same answer) |
| U3-2 | `if (T) A [else B]`, `if (T) <leaves>` followed by the rest `R` of its block (U2-1's three positions), where `T` holds a term `typeof x === 'object'` and decides `true` or `false` for every `dict` (`dict_decides`: `typeof x` against a string, `x` against `null` / `undefined`, `Array.isArray(x)`, and `!`, `&&`, `\|\|` of those), `x` a local binding nothing assigns not already proven `dict`: the branch a `dict` takes is lowered first under `if type(x) is dict:` with `x`: `dict` (and `T`'s own narrowing), then the whole statement as before (`if` becomes `elif`). A `dict` subclass, a mapping and a `_JsMap` fail `type(x) is dict` and run the general copy. Not split: a copy that would read nothing by name (the general lowering alone), a guard in an expression, a region of more than 40 statements (U2's code-size guard), a branch absent for a `dict`. Compile set at J103-U3: 13 splits (`experiment.py` `line` x2, `shiftwork.py` `record` x2, `jobbudget.py` / `workplan.py` `raw` x2, `repo.py` `v` x2, `graph.py` `d`, `usage.py` `e`, `replynative.py` `rec`, `updatecheck.py` / `skills.py` `entry`) | new emitter rule (J103-D9 design (c)) | `tests/j103_u3.rs` (the split forms; the size guard at 40 / 41 statements; `typeof x === 'object'` alone and with `x !== null` split too: `typeof` of a `dict` is `'object'`; mutant "`isinstance(x, dict)`" red on the grid: a `dict` subclass whose `__contains__` answers otherwise) |
| U3-3 | a hoisted callback (`_js_fnN`, a block body) carries the meet of its `return`s (`undefined` when it can run off its end; returns of functions nested in it not counted); `xs.map(cb)` answers an `own` list whose elements are that fact; an inline `.map` comprehension's answer the same of its body. An inline `every` / `some` / `map` / `filter` callback's parameter, a `sort` key lambda's and a `sort` comparator's two are bound to what every element of the receiver is (`Fact::elem`, shallow) when the receiver is a proven list. `xs.sort(...)` answers `xs` with the same elements (not `own`). Sealed uses (J91-3), so such a list keeps its elements: the iterable of an inline comprehension, `[...xs]`, and `xs.sort(...)` whose answer is not held (a statement, or the receiver of an inline comprehension). `experiment.ts` `rank`: `keyed`'s `x.k` and `x.e` read inline (`x.e.id` still `_js_get`: an entry is not proven) | new fact flow (J103-D9 design (c), the fresh-literal proof) | `tests/j103_u3.rs` (`fresh_*`, `mixed_*`: a callback that may return its argument, `held_*`: a sorted list held and changed; mutants "the first return only", "sort sealed when held", "a callback parameter a `dict` whatever the receiver" red on the grid) |
| U3-4 | `Number.isFinite(x)` true (a narrowing: the consequent, the rest after `if (!Number.isFinite(x)) <exits>`) adds `finite` to what `x` already is, `Number` not a local; nothing while `x` is still optimistic. `BigInt(Math.trunc(x))`, `x` a name proven an exact `float` (`f64`) and `finite`: `_JsBigInt(int(x))`, `big` (`int` of a finite float truncates toward zero, as `Math.trunc`; `-0.0` gives `0`; no `x >= 0` needed); `.value` of `_JsBigInt(int(x))` is `int(x)` | new fact, new emitter rule (J103-D9 design (d)) | `tests/j103_u3.rs` (`finite_*`, `total_*`, `inf_*` over the grid's NaN, +-Infinity, -0, 5e-324, 1e300, MAX_VALUE and their negatives; mutants "`int(x)` without `finite`" and "`finite` on the false side" red on the grid) |
| U4-1 | a constructor in a class that extends an Error class (audit cause E1): `super(...)` must be its first statement and its only `super`; `constructor(p...) { super(a...); <rest> }` lowers to `def __init__(self, p..., *_):`, the parameters' defaults, `<Base>.__init__(self, a...)`, the class's fields in declaration order, then `<rest>` (ES2022: fields are defined once `super` returns). `super()` with no argument passes none. A constructor's `return;` is `return` (`__init__` answers `None`; it was `return _JS_UNDEFINED`, a TypeError, in any class). Refused, one sentence each: `constructor in a class that extends Error whose first statement is not super(...)`; `super(...) anywhere but as the first statement of a constructor` (a second, nested, conditional or misplaced call, and any `super(...)` outside such a constructor); `this before super(...)` (`this`, `this.x`, `this.m()`, `this[k]` in `super`'s arguments); `return of a value in a constructor` (an Error class's). Compile set at J103-U4: 1 site (`errors.ts:10`) | new emitter rule (audit E1) | `tests/j103_u4.rs` (`j103_u4_error_constructors_answer_as_node`: 7 classes, 14 probe lines equal on Node and the compiled Python: message, name, own fields, `String(e)`, `instanceof`, `catch` by class; the lowering; `j103_u4_refusals`); `tests/refusals.rs` `class`; red on 3412429d: `tests/j103_u4.rs` rows 1-3 (scratch copy of the base compiler) |
| U4-2 | `new.target.name` in a constructor (not in a function nested in it): `_js_new_target_name(self)`, the class's own `_js_name` (a compiled class) or `__name__` (a Python subclass), a `str`; any other `new.target` refused (`new.target other than new.target.name in a constructor`; a bare `new.target` stays `expression`) | new emitter rule, new runtime helper | `tests/j103_u4.rs` (`Base` / `Sub` / `Late` / `Extra`; a hand-written subclass `Hand` reads `'Hand'`) |
| U4-3 | a `[[python_args]]` host row (module, name, optional `doc`, why) names a class that `extends Error` itself: it is `class <name>(_JsPyArgsError):`, followed by `_js_class_doc(<name>, <doc>)` when the row gives a `doc` (set after the class statement: mypyc gives every non-native class a filler `__doc__` after its body runs, so a docstring in the body holds only interpreted), and a constructor that passes its parameters to `super` unchanged is `def __init__(self, *_js_args): _JsPyArgsError.__init__(self, *_js_args)`, then each parameter the fields or the rest read, `p = _js_args[i] if len(_js_args) > i else _JS_UNDEFINED`, the fields and the rest. `_JsPyArgsError.__init__` is `Exception.__init__(self, *args)` (so `args`, `str()`, `repr()` and pickling are CPython's for any arguments) and sets `message` to `String(args[0])` when one is passed (`str()` for a value JS cannot hold, which only a Python caller passes); `__str__` is `Exception`'s. Compiled subclasses inherit it. Refused: `[[python_args]] class that does not extend Error itself`; `super(...) in a [[python_args]] class that does not pass the constructor's parameters on unchanged`; a row with no why or declared twice (host file). bantamkit: one row, `errors.ts` `BantamError` (owner ruling 2026-12-12, design B); the adapter hybrid `_lazy_bantam_error` and its row are retired | new host row, new runtime class (J103-U4) | `tests/j103_u4.rs` (`j103_u4_python_args_*`: 3 classes x 7 shapes against `Exception(*args)`, pickle, JS face); `runtime-py/tests/test_bantam_error_construction.py` (19 classes x 7 shapes; red on 3412429d: 44 failures, 32 of them the 8 generated subclasses' JS construction) |
| U5-1 | `index` / `input` of a binding proven what `exec` answers (the `match` fact: `None` or a `_JsMatchArray`; `m!` too) read as a value are `_js_get`, even where a class of the call declares a method so named (audit N1) | narrowed refusal | `tests/j103_u5.rs` row 1 (7 answers equal on Node and Python, astral input included; `null.index` throws on both; twins: a parameter typed `RegExpExecArray`, `m.map`, a cast; mutant "any receiver" red; red on 87441a3a) |
| U5-2 | a property READ is held to the method names of the adapter classes, its module's own classes, and the exported classes of the compiled modules it imports, directly or through the call's modules (type-only imports and re-exports too): J89-5a widened to exported classes. Elsewhere the read is `_js_get`, and `_js_object_get` refuses a method of an instance that is handed to the module (`ts2py: reading the method 'first' as a value is outside the subset`). Calls keep the whole call's names | narrowed refusal | `tests/j103_u5.rs` row 4 (answers equal on Node; run-time refusal of an instance handed in; twins: a direct, a type-only and a transitive import, `row.map`; mutant "no import walk" red) |
| U5-3 | a receiver's DECLARED type: J87's annotations, plus a class type (data fields: a data annotation, a class-typed field, a literal initializer; never a name a method or accessor shares), the declared type of an unannotated `const` / `let` bound to `new C()`, a call of a module function of the call with a declared return type, `a ?? b` / `a \|\| b` of two declared values, `e!`, a declared binding; each element of a declared tuple (`const [a, b] = f()`); a call used as the receiver. A member the declared type makes data is read as data (`_js_get`). A function without a declared return type, a method call's answer and a cast declare nothing. A class adapter row's class (read from its module) is a class type here. Not taken: a destructured parameter (the compiler refuses the construct, `destructuring parameter`; 0 sites in the audit); an interface or alias, and a function's answer, imported from a module that is not compiled (`parseArgs`' answer in `cli.ts`, `memory/cli.ts`; `originStat` in `status.ts`): reading them needs the adapter function rows' types, left for a later unit | narrowed refusal | `tests/j103_u5.rs` row 3 (11 answers equal on Node; twins: a class method, a field typed `Fn \| null`, a function with no return type, a cast, `O \| Store`; mutant "any declared receiver" red) |
| U5-4 | `o["k"]`, a string literal key, on a receiver declared a string-keyed record (`Record<string, T>`, `Readonly<...>`, string index signatures only, an alias or interface of one, with `\| null` / `\| undefined`) or proven `dict` (J103-U3): `_js_get(o, "k")`, unless `k` is one of `Object.prototype`'s names or `apply` / `bind` / `call`; `this`, a cast, `any` stay refused | narrowed refusal | `tests/j103_u5.rs` row 2 (9 answers equal on Node; a class instance passed as the record refused at run time; twins: a cast, `any`, `toString`, `call`, a class-typed binding, a literal with an extra property; mutant "any receiver" red) |
| U5-5 | the async-member set (SUBSET.md *Async functions*): `r.m()`, `r` DECLARED (as U5-3) one or more classes, each a compiled class or a class adapter row's class read from its module, each NOMINAL (a `private` / `protected` / `#` member), each declaring `m` as its own sync method, and no class of the call or of those modules extending one of them by name (any class with a non-name base extends all) declaring `m` async: a sync call. Beside CX-8 (f75fad96, the property half), not an edit of it | narrowed refusal (audit A1) | `tests/j103_u5.rs` row 5 (11 effects in Node's order; twins: a structural class, an async override in a subclass, `any`, a cast, a union with an async class, the async class itself; adapter case nominal / structural / async subclass; mutants "nominal ignored", "overrides ignored" red) |
| U6-1 | `s.startsWith(p, i)` / `s.endsWith(p, e)`: the position ToIntegerOrInfinity (a BigInt throws JS's `Cannot convert a BigInt value to a number`), clamped to [0, length] in UTF-16 units (audit B1a) | widened (2-argument form) | `tests/j103_u6.rs` b1a (9 texts x 8 needles x the value grid, lone surrogates and astral characters included, equal on Node and Python); twin: a third argument, `argument count` |
| U6-2 | `String.fromCharCode(...codes)` ToUint16 each; `Number.isSafeInteger`; `Object.is` (SameValue); `Number.parseInt` = `parseInt` (its radix now ToInt32: a NaN radix raised Python's ValueError before); `Math.fround` (float32 round trip, overflow to an infinity) (audit B2a-B2d) | new builtins | `tests/j103_u6.rs` b2 (the value grid, float32 edges and every parseInt radix edge equal on Node and Python); twins: `Object.is(a)`, `Number.parseFloat`, `Math.log`, `Array.from` stay refused |
| U6-3 | `a.unshift(...xs)`, `m.clear()` (Map / Set), `s.matchAll(re)` (a `g` regex literal, only as a for-of's iterable or an array spread; empty matches advance one unit as `AdvanceStringIndex`), `s.replaceAll(a, b)` (two strings, no `$` in `b`), `x.toExponential()` (no digits argument) (audit B3) | new methods; 4 new run-time sentences | `tests/j103_u6.rs` b3; twins: `const it = s.matchAll(/a/g)` (`matchAll anywhere but as a for-of's iterable or an array spread`), `toExponential(2)` / `m.clear(1)` (argument count), `xs.shift()`; run time: `.replaceAll()` with a `$` replacement or a regex, `.matchAll()` of a non-`g` regex |
| U6-4 | `&`, `\|`, `^`, `~`, `>>>` on numbers: ToInt32 / ToUint32 (`_js_band` / `_js_bor` / `_js_bxor` / `_js_bnot` / `_js_ushr`, an int); on operands PROVEN BigInt (and `<<` / `>>` on them): exact (`_js_big_*`), JS's mixing TypeError, `>>>` JS's TypeError, a left shift past 2**20 bits outside the subset (audit B4) | widened (operators) | `tests/j103_u6.rs` b4 (the value grid x 13 counts: -1, 0, 31, 32, 33, 2**31, 2**32, NaN, ±Infinity, -0, fractions; 5 BigInts); twin `b >>>= 1` (compound assignment). `tests/refusals.rs` and `ts2py-bantamkit/tests/g3_store.rs`: the `a >>> 1` twin became `a ** a` (the remaining refused operator) |
| U6-5 | `import { a as b } from './m.js'`: `from .m import a as b` (`b` in Python spelling, a class's own spelling for a class); value and type; the renamed RE-export stays refused (audit B5) | narrowed refusal | `tests/j103_u6.rs` b5 (`abbka3true:true:no` on both); twins: a renamed re-export, a renamed import of a missing name, a renamed import colliding with a module name |
| U6-6 | regex flag `i` on a pattern whose every literal is ASCII (no character past U+007F, no `\x` / `\u` escape naming one): `(?i)` under `re.ASCII`, so `k` never matches U+212A, `s` never U+017F, `i` never U+0130 / U+0131, as in V8 without `u`; otherwise refused, `regex flag i on a pattern that is not all ASCII` (audit B6) | narrowed refusal | `tests/j103_u6.rs` b6 (each pinned pattern over every code point 0..0x10FFFF equal on Node and Python); twins `/ſ/i`, `/K/i`, `/[Ā-ſ]/i`, `/\xe9/i`, `/a/m`, `/a/iu`. `ts2py-bantamkit/tests/codec.rs`: the `/a/i` twin became `/é/i` with the new sentence |
| U6-7 | `x.toString(radix)`: V8's sentence `toString() radix argument must be between 2 and 36`; an integer past 2**53 in a radix that is not a power of two is outside the subset (V8 writes zeros for the low digits: `1e21.toString(36)`) (audit B1c) | corrected message; new run-time refusal | `tests/j103_u6.rs` b1bc |
| U6-8 | `_js_m_endsWith`'s ASCII path returns `True if ... else False`: under mypyc 2.4.1 the narrowed `str.endswith` came back as the C int 1 / 0 (found by the compiled grid, 20 answers) | runtime fix (compiled only) | the compiled value grid (`endsMd` cases) |
| UM1-1 | host rows `[[async_kept]]` and `[[async_boundary]]` (`module`, `name`, `why`; `host.rs`), owner rulings 2026-12-12 mixed mode 1 and 2: each row says why; a function is named once; a boundary names no adapter; a kept row on an adapter needs a `promise = true` function row whose Python is a top-level `async def`. Per call (`lib.rs`, `check_async_rows`), a row whose module is compiled names a top-level function of it that is `async` in TypeScript, and a kept one is not exported. Sentences: SUBSET.md, *Kept async functions and boundaries* | new host rows, new refusals | `tests/async_mixed.rs` `host_rows_are_checked` (7 cases), `refused_shapes_are_named` (rows on a sync function, on exported functions, on no function) |
| UM1-2 | the colouring checks (`lower.rs`): `await` of a kept callee (a kept module function, a kept adapter imported or of a namespace import) in a kept function is kept, in a boundary is `_js_run_sync(...)`, elsewhere refused; a kept callee not awaited in a kept or boundary function is refused by its own sentence (before: R1's `async call ...` sentence); a kept row whose body awaits no kept function, and a boundary row whose body crosses into none, are refused; `await` of a kept function where the lowering writes a lambda (`&&`, `\|\|`, `??`) is refused. The rows are explicit, so each check is local to one body: no fixpoint is needed (the brief's fixpoint served an inferred mode, which the owner did not choose) | new refusals | `tests/async_mixed.rs` `refused_shapes_are_named` (13 cases), `without_rows_erasure_is_unchanged` |
| UM1-3 | emission: a kept module function is `async def` with one body (its signature untyped, so no `__typed` twin and no guarded entry); `await k(...)` of a kept callee in it is `(await k(...))`; an erased callee is called plainly; the async-member rules (C1-3, CX-4, CX-8, U5) are unchanged (kept rows name top-level functions only, not members) | new emitter rule | `tests/async_mixed.rs` `kept_and_boundary_emission`, `mixed_mode_answers_like_node` |
| UM1-4 | `_js_run_sync(coro)` (runtime): no loop running in the thread: `asyncio.Runner` with `asyncio.eager_task_factory`; a loop running: a private `Runner` on a worker thread (`ts2py-run-sync`) in a copy of the caller's context, the caller waiting on an `Event` (CPython 3.12's `join()` interrupted by a signal marks a running thread stopped); the coroutine's exception re-raised as itself, with no `__context__` from the probe; interrupted, it cancels the worker loop's tasks (`_js_run_sync_cancel`) and waits for the worker. `asyncio`, `threading`, `contextvars` imported at the crossing. Mixed mode 3 | new runtime helper | `tests/async_mixed.rs` `mixed_mode_answers_like_node` (Node, pure), `crossings_hold_on_python_alone` (`checks.py`: running loop, same object, contextvars, re-entrancy, `KeyboardInterrupt` on both paths, no thread left), `mixed_mode_answers_like_node_compiled` (`TS2PY_MYPYC`) |
| UM2-1 | eager tasks (`lower.rs`, `call`): in a kept body a kept call in a consuming position (a combinator member, a chain's receiver, a promise `const`, a `for await` array member) is `_js_start(k(...))`, `asyncio.eager_task_factory` on the running loop: run to its first `await` at the call, as JS. No `await` moves into a lambda | new emitter rule | `tests/j103_um2.rs` `grid_answers_like_node` (`eager`), `concurrent_emission`; mutant `eager-start` (a plain `asyncio.Task`) red |
| UM2-2 | real awaits (`types.rs`, `Assume::concurrent`): the kept functions that use a concurrent form, closed over the kept-call edges either way, emit each `await` as `(await _js_await(...))` (one loop turn after it settles, as a JS job); in them `await` of an erased async function that awaits (`Assume::awaiting`), of a boundary, an imported async function or a non-kept adapter is refused, and `await` inside `&&` / `\|\|` / `??` is refused. Other kept functions keep UM1-3 | new emitter rule, 2 new refusals | `grid_answers_like_node` (every scenario beside a 60-turn ticker), `refused_forms_are_named`, `accepted_twins_compile`; mutants `await-settled-turn`, `concurrent-closure` red |
| UM2-3 | combinators and chains (runtime `_js_combine`, `_js_then`, `_js_finally`, `_js_resolve`): `Promise.all` / `allSettled` over an array literal or its `.map` with an inline arrow, `Promise.race` over a non-empty array literal, `.then` / `.catch` / `.finally` with inline arrow handlers, each a job after its promise settles; a handler's promise adopted a job later; `finally` built from `then`. Refused: `Promise.any`, `race` over anything else, other operands, extra arguments, a handler that is not an inline arrow, a promise not observed (dropped, read elsewhere, or a `const` not observed in its own block before the function waits or leaves). Owner rulings mixed mode 6: real concurrency in kept functions only | new runtime helpers, 8 new refusals | `grid_answers_like_node` (`allOk`, `allFails`, `settled`, `race`, `chains`), `refused_forms_are_named` (25 cases); mutants `all-first-rejection`, `settled-shape`, `race-first`, `then-adopt-job`, `finally-awaits-handler`, `local-observed-by-end` red |
| UM2-4 | async arrows in a kept function: a `const` one is a nested `async def` (called like a kept function); a handler or a combinator's `.map` callback is a hoisted `async def` started through `lambda *_js_a: _js_start(...)`; anywhere else refused. Not the MCP sites (`mcp/server.ts:1311`, `:1327`: arrows in the sync `buildServer`, handed to the SDK and to erased code; J103-UM2 report) | narrowed refusal, 1 new refusal | `grid_answers_like_node` (`arrows`, `chains`), `refused_forms_are_named`; mutant `async-arrow-started` red |
| UM2-5 | `for await` (runtime `_JsForAwait`, entered by `async with`: no `await` in an `except` or `finally`, which mypyc 2.4.1 compiles losing the exception being handled): over an array literal (JS's async-from-sync iterator, its turns) or a call's answer (a list, or an async iterator: one turn per `next()`; an early exit awaits `aclose`); null, undefined and what JS cannot iterate are V8's TypeErrors (V8's messages, the call named); a string, Map, Set or generator outside the subset at run time | narrowed refusal, 2 new refusals, 1 run-time refusal | `grid_answers_like_node` (`forAwaits`, `iterables`, `notIterable`), `checks_hold_on_python_alone` (`syncIterable`); mutants `for-await-array-turn`, `for-await-close` red |
| UM2-6 | `_js_run_sync` drains (`_js_run_main`, `_js_drain`): the crossing answers after every task the kept call left running has ended; cancelled, it leaves at once. The refusals of R1's concurrent forms in an erased or boundary function end with a hint naming the rows to add (5 expectations in `tests/async_erasure.rs` changed for it) | runtime change, sentence change | `checks_hold_on_python_alone` (leftover, interrupt mid-`Promise.all` on both paths, no task, thread or report left); `refused_forms_are_named`; mutants `drain-leftover`, `refusal-hint` red |
| UM3-1 | host row `[[async_callback]]` (`module`, `name`, `param`, `why`; `host.rs`, `callback_rows`): a parameter (0-based) of a registration adapter, an adapter row of kind `function` that answers no promise, takes a host callback; each row says why; a parameter is named once. Owner, 2026-12-12 ("finish the compiler"): mixed mode follows what the TypeScript writes, and the only real concurrency in the tree is an SDK awaiting handlers on its own loop | new host row, 4 host-file errors | `tests/j103_um3.rs` `callback_rows_are_checked` (4 cases); mutants `row-why-dropped`, `row-promise-accepted` red |
| UM3-2 | registration calls (`lower.rs`, `callback_args`, `host_callback`): an argument at a host-callback parameter of an imported registration adapter (by name, or a `node:` namespace member) is an async arrow, an async arrow a `const` holds for one, or a kept module function; an async arrow is a nested `async def _js_fnN` before the statement, handed over unstarted (the host calls it and awaits it on its own loop); its body is a kept body that runs work at once (UM2-2: every `await` real, `_js_await`); a kept function there is its name (the one place a kept function is a value); the module function lowered (an arrow's) or the kept function (by name) joins `Assume::concurrent`, so the kept functions a callback awaits await for real. Refused: an async arrow at another parameter of a registration adapter, a callback where it cannot be hoisted (inside a callback argument), anything else at a callback parameter | new emitter rule, 3 new refusals | `host_answers_like_node` (6 host scenarios + a boundary line, Node = pure = mypyc), `host_answers_like_node_compiled` (`TS2PY_MYPYC`), `host_callback_emission`, `namespace_registration_compiles`, `refused_forms_are_named` (10 cases), `accepted_twins_compile` (4); mutants `host-concurrent-noop`, `named-callback-not-concurrent`, `slot-value-open`, `wrong-slot-dropped`, `kept-fn-slot-closed`, `callback-place-open` red |
| UM3-3 | an async arrow held for a host callback: `const f = async (...) => ...` in a function that is not kept, in a module that imports a registration adapter, is a nested `async def` (a kept body that runs work at once) whose reads are only as a host callback, the callee of `await` (from a kept body), or a Promise-callable argument of a kept call in a kept body (either branch of a conditional argument counts); elsewhere refused. Without a registration import the R1 / UM2 sentence stands | narrowed refusal, 1 new refusal | `host_answers_like_node` (`sample`), `refused_forms_are_named`; mutant `host-arrow-read-open` red |
| UM3-4 | Promise-callable bindings in kept bodies: `await s(...)`, `s` a binding annotated Promise-callable, is `(await _js_await(_js_started(s(...))))` (an `async def` it holds is started; a plain function's answer awaited one turn) and a concurrent form (the function joins `Assume::concurrent`; before, UM1-3 called it plainly); a kept body hands such a binding only to a kept call (`kept_args`): to any other call or constructor, or into a member, it is refused (`kept_escape`). J103-CX widened: either branch of a conditional handed to a Promise-callable parameter or binding may be a Promise-callable binding (`c ? s : null`) | changed emitter rule, 1 new refusal, widened read | `host_answers_like_node` (`draft` awaiting `sample`; `ask` awaiting a boundary caller's sampler), `checks_hold_on_python_alone` (a plain function and an `async def` through the boundary, with no loop and inside one), `refused_forms_are_named`, `accepted_twins_compile`; mutants `binding-not-started`, `binding-await-not-noted`, `kept-escape-open`, `escape-member-open`, `conditional-read-closed` |
| UM3-5 | the chain requirement, with no new sentence: a callback's `await` of an erased async function that awaits is UM2's `await of an erased async call in a kept function that runs work at once (... give it an async_kept row)`; an erased function's `await` of the loop-bound kept adapter is UM1's `await of a kept async function in an erased function (...)`. So every function from a host callback down to the host's loop-bound call is kept. No runtime helper added; no generated byte moved (0 bantamkit rows) | documented rule | `refused_forms_are_named` (the unkept chain, the erased await of the adapter), `accepted_twins_compile` (the chain kept) |
| UM4-1 | method rows (`lib.rs`, `check_async_rows`; `lower.rs`, `top_methods`): `[[async_kept]]` / `[[async_boundary]]` may name `Class.method`, an `async` instance method of a top-level class of the module. Refused: a name that is no such method, a static method / accessor / constructor, a method not `async`, a kept row on a name a builtin method shares (`is_builtin_method`: the JS method tables), a kept row on a public method of an exported class (owner ruling mixed mode 2; a `private` method is accepted and is `_js_kept_<name>` in Python). A kept method that awaits nothing kept and a boundary method that crosses into nothing are refused as functions are | new host-row form, 7 new refusals | `tests/j103_um4.rs` `refused_forms_are_named` (14 cases), `accepted_twins_compile` (7); mutants `row-static`, `row-not-async`, `row-builtin`, `row-exported`, `method-no-loop`, `method-boundary-nothing`, `private-name` red |
| UM4-2 | emission (`lower.rs`, `class_decl_body`, `hoist_closure_methods`): a kept method is `async def` (a private one `_js_kept_<name>`), a kept body that always runs work at once (UM2-2: every `await` `(await _js_await(...))`); a boundary method a `def` crossing at `_js_run_sync`; a hoisted closure method forwards with `return await`. Classes stay `native_class=False` (no native class or trait is emitted), so mypyc compiles a kept method as a coroutine method of a non-native class, an override of an erased base's `def` included | new emitter rule | `methods_answer_like_node` (10 host scenarios + 3 sync-API lines, Node = pure), `methods_answer_like_node_compiled` (`TS2PY_MYPYC`), `kept_method_emission`; mutant `method-concurrent` red |
| UM4-3 | dispatch (`lower.rs`, `method_dispatch`): `x.m(...)` is a kept call when every implementation that may answer it is kept, plain when none is, refused when mixed. Candidates: on `this`, the class and its subclasses; on a receiver declared as nominal classes (J103-U5), those and their subclasses; otherwise (TypeScript is structural) every class of the call declaring `m` that does not declare it `private`, plus every adapter class row listing `m` (whether or not its module was read); each answers with its own `m` or its nearest base's. A kept call is awaited as a task started at the call (`_js_start(_js_invoke(...))` or `self.m(...)`) and follows UM1's colouring (refused unawaited, or awaited from an erased function) | new emitter rule, 2 new refusals | `methods_answer_like_node` (`draft`'s walk over `Asker`, `probe`'s nominal receiver), `refused_forms_are_named`; mutants `mixed-refusal`, `adapter-by-name` red |
| UM4-4 | held Promise-callables (`lower.rs`, `held_stores`, `held_read`, `allow_promise_args`): a kept body may hand a Promise-callable binding to a constructor at a parameter the constructor stores as `this.f = p` (top level) in a class with a kept method; `this.f` is then a Promise-callable binding inside that class's kept methods (UM3-4's `_js_started`), and any other read of a member of that name in the call is refused | widened UM3-4, 1 new refusal | `methods_answer_like_node` (`SamplingLink` holding `sample`), `checks_hold_on_python_alone` (the sampler on the host's loop; cancellation through the method and the interface call), `refused_forms_are_named` (3 held-field cases); mutants `held-read`, `held-binding` red |
| UM4-5 | adapter class methods (`host.rs`, `async_rows`, `adapter_method`, `class_defines_async`): `[[async_kept]] Class.method` on an adapter class row needs the row to list the method and the adapter module's class to define it as `async def`; a boundary row there is refused | 3 new host-file errors | `adapter_method_rows_are_checked`; mutants `host-boundary`, `host-listed`, `host-async-def` red |
| UM4-6 | not built: kept functions or methods across modules (a kept function cannot be exported, and an exported class's kept method is private), so the MCP GetPrompt chain (`mcp/server.ts` -> `skillpropose.ts` -> `skilldraft.ts`) needed an owner ruling (given 2026-12-13 and built by J103-UM5: UM5-1 to UM5-7); a subclass hand-written in Python is the porter's to declare (SUBSET.md, *Kept methods*). No runtime helper added; no generated byte moved | documented limit | `refused_forms_are_named` (an erased caller of a kept method); the J103-UM4 report's cross-module probe |
| UX-1 | (review F1) a held field read the compiler cannot see: a holder class writes `_js_held: _ClassVar[frozenset[str]] = frozenset({...})` (its held fields; no list on any other class, so no generated byte moves), and `_js_object_get` raises `ts2py: reading 'f' of <Class>, a member holding a Promise-callable binding for its kept methods, anywhere but in those kept methods is outside the subset` for one (a helper's computed key, `Object.entries`, a spread). `_js_await` and `_js_promise` start a coroutine they are handed (`_js_started`), so a kept body awaiting the call of an `async def` it could not type answers the value. 33 escape routes probed (scratch grid, Node vs pure Python): 12 answered a coroutine object or warned "never awaited" at 896c8c9e, 0 now (14 refused at compile time as before, 5 equal, 14 refused at run time; `Object.entries(this)` in a kept method moved from equal to refused, since it hands out the held callable) | runtime change, emitter change, 1 new run-time refusal | `tests/j103_ux.rs` `held_member_escapes_are_refused_or_equal` (14 routes, Node pinned; pure and `TS2PY_MYPYC`), `holder_class_lists_its_held_fields`, `await_starts_a_coroutine`; red at 896c8c9e: 3 of 4 failed (`(<coroutine object smp ...>, ...)` for `('a!', ['b!', 'c!'], 'd!')`) |
| UX-2 | (AMENDED by UX3-1: a host's loop is no longer changed, only a boundary's; and by UX3-6: (2) and (3) refuse less) (review F3) the three UM2 residuals: (1) `_js_jobs_first` (runtime): a loop a kept body runs on (a boundary's, a host's at the first kept step: `_js_start`, `_js_await`) defers each timer (`call_at`), I/O event (`_add_callback`, a descriptor queued once while it waits) and thread-handed callback (`call_soon_threadsafe`; the interrupt's own cancel bypasses it) behind every ready JS job (`_JsMacrotask`); a non-`BaseEventLoop` refused. (2) `_js_run_main` / `_js_left_running`: work still running when the kept call ends is cancelled and refused (UM2-6's drain removed). (3) `lower.rs` `block` / `block_holds_promise`: a kept block holding a promise `const` keeps a live list (`_js_liveN`, `_js_seen` at each observation) and, on a throw, `_js_unobserved` refuses a pending or rejected promise left in it. 3 new run-time refusals | runtime change, emitter change | `tests/j103_ux.rs` `async_residuals_answer_as_node_or_refuse` (+`_compiled`; 9 scenarios, Node exit codes pinned), `host_loop_runs_jobs_first`, `unobserved_guard_emission`; `tests/j103_um2.rs` `CHECKS` (leftover: returned the drain, now refused) and `concurrent_emission` (lines inside the guard) changed for it; red at 896c8c9e: 7 of 9 scenario lines answered otherwise (leftover, pending, rejected, inside, timer, twoTimers, io), `host_loop_runs_jobs_first` and `io_event_waits_queued_once` failed; 11 mutants red |
| UX-3 | (review F2) a `[[python_args]]` class's own constructor lowers `this.k = v` to `_js_init_own(self, "k", v)`, and `_JsPyArgsError.__init__` sets `message` only under the same test: `_js_user_defines(obj, k)` is true when `k` is on the instance already or in the `__dict__` of a class the MRO reaches before the first compiled one (own `_js_name`). A hand-written Python subclass's `name` / `message` (before `super().__init__`, class attribute, property) is its own again, as on v0.40.1's `Exception` base; a read-only property no longer makes the class unbuildable. bantamkit: `errors.ts` `BantamError` (`errors.py` one line); its in-repo subclasses define neither attribute, so no answer of theirs moves | emitter change, runtime change | `runtime-py/tests/test_bantam_error_construction.py` `test_a_python_subclass_keeps_its_own_name_and_message` (7 shapes, v0.40.1's answers; red at 517aacec: 7 of 7); `tests/j103_u4.rs` two emission pins changed for it; mutants in the J103-UX report |
| UX-4 | (review row b) `_PyResolveRuntimeError` / `_PyResolveValueError` (adapters) set `__name__` beside `__qualname__`, so `repr()` and `type(e).__name__` read `RuntimeError('m')` / `ValueError('m')` (v0.40's builtin); pickling, `except`, `isinstance` and the traceback line unchanged (scratch probe: only those two readings move). `_js_constructor_of` reads `_js_name`, unchanged | changed (adapter) | `runtime-py/tests/test_builtin_faced_pickle.py` asserts `repr()` and `__name__` for every enumerated class (red at edff5ea5: 2 of 5 classes); mutants `b-runtime-no-name`, `b-value-no-name` red |
| UX-5 | (review F4) `_js_get` on a callable (`_JS_FUNCTION_PROPS`) or a regex (`re.Pattern`, `_JsGlobalRegExp`; `_JS_REGEXP_PROPS`) reading a key JS answers raises `ts2py: reading 'k' of a function is outside the subset` / `... of a regular expression ...` (it answered `undefined`); a direct `foo.name` / `foo.length` / `r.source` reaches the same branch (`_js_get`, `_js_len`) | 2 new run-time refusals | `tests/j103_ux.rs` `function_and_regexp_properties_answer_as_node_or_refuse` (13 reads, Node pinned: 9 refused, 4 equal; red at 896c8c9e: 8 answered `undefined`, `reDirect` refused with the `+` sentence) |
| UX-6 | (review F7, a nit; no change) U2's `f64` fast path and the helper differ only for an `int` subclass whose `__eq__` always answers True (4 of 1,711 split-against-twin pairs, J103-UR probe p2): the split answers JS's `false`, the twin `true`, because `_js_mul` returns `int` and the fast path `float`. The split is the one that gives the JS answer, so nothing moves | none | J103-UR report F7 |
| UX2-1 | (row e1) `x.toString(radix)`, radix other than 10, of a fraction or of a number past 2**53: `_js_double_to_radix`, V8's `DoubleToRadixCString` step for step on doubles (fraction digits while the rest is at least half the gap to the next double, the last rounded half to even with a carry back through the digits; integer digits by `fmod` and exact division after one `0` per division that leaves the integer at or past 2**53). An integer up to 2**53 keeps its exact digits. The two run-time refusals (`... of a fraction ...`, `... of an integer past 2^53 in this radix ...`) are gone | widened (runtime) | `tests/j103_ux2.rs` e1 (every radix 2..36 x 35 numbers and their negations, Node pinned); `tests/j103_u6.rs` b1bc's two refused probes now answer V8's digits (`10.1`, `5v1j4f4ds7c000`); scratch grid 13,778 cases incl. 12,250 radix cases over random doubles to 1e308, pure and mypyc, 0 differ; 192,314 more radix cases (random bit patterns, the 2**53 x radix**k borders, numbers one or two doubles from an integer) on the runtime function against Node, 0 differ. The carry into the integer part is V8's branch and is kept, but no double reaches it (the fraction is at least a whole gap below 1, the test needs it within half a gap: 0 of 1,692,109 probed inputs), so the mutant that drops it survives |
| UX2-2 | (row e2) a `g` regex's matches for `match` and `replace` are `_js_global_matches` (each search from the last end, one unit further after an empty match, as `lastIndex` steps), not `finditer` / `sub` (which try a longer match at an empty match's position) | changed (runtime) | `tests/j103_ux2.rs` e2 (13 texts x 13 patterns, Node pinned) |
| UX2-3 | (row e3) ToNumber of a BigInt throws JS's `TypeError: Cannot convert a BigInt value to a number` (`_js_to_number`; it raised AttributeError); `slice`'s bounds are ToIntegerOrInfinity (`_js_slice_bound`, for a bound that is not a plain int: `null` is 0, a string its number, a BigInt throws; they raised Python's TypeError / ValueError) | changed (runtime) | `tests/j103_ux2.rs` e3 (13 values x 10 builtins, Node pinned) |
| UX2-4 | (row e4, audit B2e) `Array.from(items, mapFn?)`: `STATIC_CALLS` row, `_js_array_from`. `Uint8Array.from` / `Uint16Array.from` stay refused (a list is not a typed array as a value; the 3 audit sites hand it on as a typed array or are FORCED) | widened (builtins); 2 new run-time refusals (`Array.from with a mapFn that is not a function`, `Array.from of a <type>`) | `tests/j103_ux2.rs` e4 (18 sources x 3 forms, a growing array, the docseams / pyjsonschema spellings; Node pinned) and twins (`Uint8Array.from`, three arguments); `tests/j103_u6.rs` b2's refused twin `Array.from(xs)` now compiles, so it moved to `Uint16Array.from(xs)`. A mapFn arrow at module top level is refused as any arrow value there (`arrow function outside a callback argument`: docseams.ts:1371) |
| UX2-5 | (row e5) typed adapter FUNCTION rows: `lib.rs` `class_registry` reads each function row's module (a readable `.ts` file not compiled in the call; not a `promise = true` row) and keeps its declared return type (`lower::fn_decls`) as `ModuleCtx::adapter_fn_decls`; `decl_of` answers it for a call of that adapter, so J103-U5 rows 2 and 3 accept `values['store']` / `originStat(p).present`. The read stays `_js_get` (run-time net) | widened (reads) | `tests/j103_ux2.rs` e5 (Node vs Python through a seam module and its Python adapters) and twins (an untyped row, a cast: compile time; an adapter answering an object with the method: run time) |
| UX2-6 | (row e6) the negation of a proven BigInt is a proven BigInt (`unary`), so `x ^ -1n` takes `_js_big_xor`; a BigInt left shift is exact up to V8's `kMaxLengthBits` (2**30 bits of magnitude) and throws V8's RangeError `Maximum BigInt size exceeded` past it (`_js_big_shift`; it was refused past 2**20 bits). An operand not proven a BigInt still takes the number helper and is refused at run time | changed (emitter, runtime) | `tests/j103_ux2.rs` e6 (10 BigInts x 10 counts, 2**30 edges, Node pinned; `huge` builds a 2**30-bit BigInt) and twins (parameters typed `bigint`: `^` and `<<` refused at run time) |
| UX2-7 | (row d) a `[[python_args]]` constructor whose body after `super(...)` only writes `this.k = new.target.name` or `this.k = '<string>'` (`python_args_fast_writes`; no declared field) starts with a one-frame path: `_js_n = _JS_PY_ARGS_NAMES.get(type(self))` (the compiled classes of the family with their JS names, listed by `_JsPyArgsError.__init_subclass__` when each class is made), else `_js_py_args_plain(type(self), ("message", k...))` (a hand-written subclass: its `__name__` when no class its MRO reaches before the first compiled one defines a key, read live); with `_js_n`, an empty `__dict__` and `self.args == _js_args`, `message` (a `str` itself, else `_js_py_args_message`) and each `k` are written into `__dict__` in the general steps' order and the constructor returns. The general steps follow unchanged for everything else. No answer moves: 31 class shapes x 12 argument tuples answer what the same module with the path cut out answers (372 lines, 0 differ, pure and with the module built by mypyc); U4's public-surface table (2,952 fields), the 51-call error-face sweep (Node vs Python) and UX's 11-shape `name` / `message` table are byte-equal to f4904019's. Measured (us, best of 7, pure / mypyc): `BantamError('m')` 0.496 -> 0.169 / 0.347 -> 0.120, raise and catch 0.571 -> 0.223 / 0.405 -> 0.173, a hand-written subclass 0.664 -> 0.299 / 0.47 -> 0.21 (the mypyc figures from a scratch build of the runtime and `errors.py`). The v0.40 base (`Exception`, no `__init__`) took 0.039: an empty Python `__init__(self, *a)` on an exception costs 0.067 by itself and one that writes two attributes 0.107, so while `vars(e)` holds `message` and `name` (migration row 631) the pure figure cannot reach twice 0.039 | emitter and runtime change, no answer moves | `tests/j103_ux2.rs` `j103_ux2_d_python_args_one_frame_construction_equals_the_general_steps` (the lowering text, the twin without the path, the 372-line grid); `tests/j103_u4.rs`'s pinned text now starts at the path's `return`; 10 mutants red (the two guards, the key list, the class list, the write order, `String()` of the message, the body test) |
| UX2-8 | (row c) two first answers read inline, each the helper's own for exactly the tested type: `Object.hasOwn(x, 'k')`, `x` a name and `'k'` a string literal, is `("k" in x if type(x) is dict else _js_object_has_own(x, "k"))`; `re.test(s)`, `s` a proven `str` that is a name, is `re.search((s if s.isascii() else _js_code_units(s))) is not None`. A receiver that is a call or an element read, a key that is not a literal and a test of an expression keep the helper call. bantamkit: 32 `hasOwn` and 66 `test` sites. `rank` (100 entries, best of 7): pure 0.125 -> 0.114 ms, target 0.099 NOT met; a scratch mypyc build of the runtime and `experiment.py` 0.069 -> 0.068, target 0.066 NOT met. The floor: with every further inline read tried by hand in a scratch copy (`e.score` and `x.e.id` under `type(e) is dict`, `typeof e !== 'object'`, `v \|\| 0`) the pure figure is 0.103 to 0.105, and those need a `:=` (refused in a comprehension's iterable) or grow all 4,067 `name.key` reads of the generated modules, so they were not landed. What the TypeScript costs: per entry `rank` calls `subscriptable(e)`, two `Object.hasOwn`, `scoreValue` (a `typeof`, a regex test, `Number()`), `\|\| 0`, `sign *` on a number of unproven kind and builds `{ k, e }`, then `every`, a two-key sort and a `map`; measured per 100 entries: `scoreValue` 0.041 (`Number()` 0.025 of it), the sort 0.024, `sign * (v \|\| 0)` 0.016, `subscriptable` 0.007, `every` 0.007 | emitter change, no answer moves | `tests/j103_ux2.rs` `j103_ux2_c_has_own_and_regex_test_inline_answer_as_node` (21 receivers x 8 reads and 10 texts x 5 tests against Node, the lowering text, the three twins); `tests/types.rs`'s pinned `pattern.search(...)` text now reads the inline form; 8 mutants red |
| UX2-2a | (row e2, second pass) `match`, `matchAll` and `replace` with a `g` regex keep `finditer` / `sub` (one pass at C speed) where they take the matches `lastIndex` steps to: always for a pattern that cannot match empty (`_js_never_empty`: the least width `re`'s own parser computes is above zero; held per pattern; False where the parser is not reachable), else when the pass met no empty match (the two step alike until the first one). UX2-2's own loop runs for the rest. Found by the D7 table: `validate-large` (a `g` replace over a 150 KB text, 170,000 matches) went 39.2 -> 45.9 ms pure with UX2-2 alone and is 39.1 with this | runtime change, no answer moves | UX2-2's test and grid (13,778 cases, 0 differ, pure and mypyc); 4 mutants red, 1 equivalent (the empty test inverted only sends more texts to the loop) |
| UM5-1 | kept exports (owner ruling 2026-12-13; `host.rs`, `Public`, `async_rows`; `lib.rs`, `check_async_rows`, `ModuleRows`, `MethodRows.public`): an `[[async_kept]]` row may name an EXPORTED top-level function or a public method of an exported class when it carries `public = "boundary"` or `public = "none"`. Refused: no `public` there; `public` on a function that is not exported, a `private` method or a method of a class that is not exported; a function or class exported through an `export { }` list. Host file: `public` not one of the two words; `public` on an `[[async_boundary]]` row. Replaces UM1's `async_kept row for an exported function` and UM4-1's `... public method of an exported class` refusals (both pins edited, still refused, with the new sentences) | new host-row field, 5 new refusals, 2 host-file errors | `tests/j103_um5.rs` `refused_forms_are_named` (18 cases), `accepted_twins_compile` (18), `public_field_is_checked`; mutants `export-no-public`, `method-no-public`, `private-public`, `private-method-public`, `listed-export`, `listed-class`, `host-public-word`, `host-public-on-boundary` red |
| UM5-2 | the private name (`lower.rs`, `kept_py_name`, pass-1 declaration, `method_py`): the kept body of an exported function or of a public method of an exported class is `async def _js_kept_<py name>` (UM4-2's convention for `private` methods, ONE for functions and methods); it is never in `__all__`; the TypeScript export keeps its name on Node. An exported kept function always counts as running work at once (`observed.concurrent`), as a kept method does | new emitter rule | `kept_export_emission` (the `__all__` of three modules; no `async def` of any module has a public name: 0), `checks_hold_on_python_alone` (`async public names 0`); mutants `kept-in-all`, `export-concurrent` red |
| UM5-3 | the generated sync public wrapper (`lower.rs`, `sync_wrapper`): `public = "boundary"` emits, right after the kept body, `def <public>(<the same parameters>): return _js_run_sync(_js_kept_<name>(<each by position>))` (a method: `self._js_kept_<name>`); `public = "none"` emits nothing. The wrapper is the name `__all__` lists | new emitter rule | `kept_export_emission`, `wrappers_hand_on_parameters` (defaults and optionals, function and method, Node = Python), `checks_hold_on_python_alone` (`wrappers`, `wrapper errors`, with no loop and inside one: value and the very error object equal the kept body's); mutants `wrapper-for-none`, `method-wrapper-for-none`, `wrapper-params` red |
| UM5-4 | kept calls across modules (`lib.rs`, `ModuleExports.kept`; `lower.rs`, the import of a kept export, `kept_imports`, `note_kept_edge`, `allow_promise_args`): an importer imports the private name (`from .m import _js_kept_f`; renamed: `_js_kept_f as _js_kept_<local>`); `await f(...)` is a real await in a kept function, a kept method or a host callback and `_js_run_sync(...)` in a boundary; the kept body that awaits one runs work at once; a renamed import keeps its declared Promise-callable parameters. Refused: `await` from an erased function (UM1's sentence naming the module), a re-export (`export { f } from`, or `export { f }` over the import); UM1's plain-call and R1's value refusals hold for the imported name | new emitter rule, 2 new refusals | `chain_answers_like_node` (12 host scenarios + 8 public-name lines, Node = pure), `chain_answers_like_node_compiled` (`TS2PY_MYPYC`), `kept_export_emission`, `refused_forms_are_named`, `wrappers_hand_on_parameters` (a cyclic import); mutants `erased-import-await`, `re-export-from`, `re-export-list`, `import-public-name`, `import-concurrent`, `renamed-promise-args` red |
| UM5-5 | kept public methods (`lower.rs`, `kept_by_private_name`; runtime `_js_invoke_kept`, `_js_kept_value`): a kept call `x.m(...)` where some class of the call keeps `m` under the private name is `_js_invoke_kept(x, "m", ...)`: the class nearest the receiver's own defining `_js_kept_m` or `m` answers (private body first), and an answer that is no coroutine is wrapped (a hand-written sync override) | new emitter rule, 2 runtime helpers (+35 lines) | `chain_answers_like_node` (the walk's `d.ask(...)` through `Drafter`), `checks_hold_on_python_alone` (`python subclasses`), `escapes_across_the_module_boundary` (11 cases); mutants `invoke-kept`, `runtime-public-first`, `runtime-no-wrap` red |
| UM5-6 | across compile calls (`host.rs`, `async_rows`, `kept_adapter`, `adapter_method`, `defines_async`; `adapters.rs`, `AdapterTable::ending`; `lib.rs`, `kept_adapters`): a kept row's `module` matches an adapter row whose `module` ends with it, so the exporter's own row (with its `public`) is the one an importing call reads through its adapter row; a `Class.method` row with `public` on an adapter class row is a compiled class of another call (the adapter module's text need not spell the `async def`). A function adapter whose Python is a top-level `async def` and that no kept row names is a host-file error: a call that cannot see the row is refused, not guessed. A kept row naming an adapter does not bind a module of the call that merely ends alike | 1 new host-file error, widened row matching | `kept_export_of_another_compile_call` (function and class, a deeper path, the rowless class call; Node = Python), `unseen_exporter_row_is_refused`, `an_adapter_row_does_not_bind_a_module_of_the_same_ending`, `tests/async_mixed.rs` `without_rows_erasure_is_unchanged` (edited: the fixture's `async def` adapters with no rows are now this error; the erasure leg runs over a copy with `def` adapters); mutants `host-async-def-no-row`, `host-public-class-text`, `suffix-kept-adapter`, `suffix-lib`, `suffix-ending`, `adapter-binds-module`, `adapter-binds-class` red |
| UM5-7 | not built: a kept export as a host callback VALUE (refused with UM3's sentence; hand the host an async arrow that awaits it); a sync function passing a Promise-callable parameter through to a holder constructor, called from a kept body (UM3-4's refusal stands: the real `defaultChain(sampler, true)` call sites build the chain in the kept body instead, porting.md *J103-UM3* item 4); a class extending a compiled class of another module. Product modules: none changed; the emitted runtime gained the two helpers of UM5-5 | documented limit | `refused_forms_are_named` (the host-callback case and its async-arrow twin) |
| UX3-1 | (review 2, B1) a host's loop is never changed. Runtime: `_js_jobs_first` is applied only by `_js_run_sync` to the loop it makes (and there a deferred callback keeps its `context`, and signals go through `_js_jobs_add_signal`); on any other loop `_js_host(loop)` answers a `_JsHostLoop` held in a `WeakKeyDictionary` (`jobs`, `waits`, `kept`, `driven`, `queue`, `epoch`), and `_js_react`, `_js_soon`, `_js_future`, `_js_task`, `_js_await` (`_js_host_wait`) count kept JS jobs and hold a kept step that waited on the host until none is ready, host completions in the order delivered; a host `async def` is driven through `_JsDriven` (a bare yield is a turn, a future yield makes its completion a host completion). Emitter (`lib.rs`): a module with an `async def` imports and calls `_js_kept_module(__name__)` after `__all__`. The non-`BaseEventLoop` refusal is reworded. Supersedes UX-2 (1) for host loops. No program newly refused; four limits (SUBSET.md *A host's loop*) | runtime change, emitter change (kept modules only), 0 product modules | `tests/j103_ux3.rs` `host_loop_answers_as_node` (8 handlers against Node) and `host_loop_is_left_alone` (`fixtures/host_loop/checks.py`, 28 lines), each `_compiled`; red at 912fc112 on the reviewer's `host1.py`: 9 of 11 host rows differ from a plain loop (2 hang), 9 loops left patched; 4 mutants red |
| UX3-2 | (review 2, M1) Python 3.11: `_js_eager_factory()` answers `asyncio.eager_task_factory` or, where asyncio has none, `_js_eager_311` (a `_PyTask` made without `__init__`'s `call_soon`, first step run at the call as the current task; a plain task when no loop runs); `_js_run_sync` and `_js_task` take the factory from it; fixture adapters import it from the runtime | runtime change | the mixed-mode suites with `TS2PY_PYTHON` a 3.11 (`j103_ux`, `j103_um2` to `j103_um5`, `async_mixed`, `j103_ux3`: 72 tests, also green on 3.13, 3.14 and 3.15); red at 912fc112: `AttributeError: module 'asyncio' has no attribute 'eager_task_factory'`; 2 mutants red on 3.11 |
| UX3-3 | (review 2, B2) constructing a `python_args` error never walks its first argument. Runtime: `_js_py_args_message(first)` answers the JS string for `None`, `undefined`, a `str`, an `int`, a `float` and `None` for anything else (then no `message` is written); `_JsPyArgsError.message` is a non-data descriptor (`_JsPyArgsMessage`) that makes it at the first read (`_js_py_args_late`: a list joined by `_js_py_args_join`, a list on its own path the empty string, past `_JS_PY_ARGS_DEPTH` = 200 `RecursionError`; a `TypeError` of `_js_str` falls to `str()`), and keeps it in the instance. Emitter (`lower.rs`): the fast path writes `message` only when it is not `None`. The 2,952-field surface table, the 11-shape table, the 51-call face sweep and the user-subclass table are byte-equal to J103-UX2's | runtime change, emitter change, `errors.py` regenerated | `runtime-py/tests/test_bantam_error_construction.py` (+57: 15 classes x 3 containers, no `__str__` call, 6 first-read messages, 4 scalars, the depth refusal); `tests/j103_ux2.rs` `D_FAST` re-pinned to the new lines; red at 912fc112: 53 of the 57 fail, compiled exit 139; 8 mutants red |
| UX3-4 | (review 2, M2) an erased `await` of a call through a value, in a host file with an `[[async_kept]]` row (`ModuleCtx::mixed`; `lower.rs` `calls_a_value`): `_js_cross(...)` in a boundary (a coroutine crosses once more, a plain value passes, any other awaitable is refused), `_js_erased(...)` elsewhere (a coroutine is closed and refused with `_JS_ERASED_AWAIT`). The reviewer's 92 routes: 63 compile-refused, 14 equal, 14 loud, 0 silent with a `ts2py:` answer missing (was 7 silent; `h10_typed_any` raises `TypeError` on both sides with different words); `y7_kept_pass_field_erased` moved from equal to loud (an erased helper that awaits an `async def` handed by a kept method) | emitter change (mixed host files only), runtime helpers, 0 product modules | `boundary_awaits_the_callable_it_hands_on` (+`_compiled`; Node pinned and run), `erased_await_is_unguarded_where_nothing_is_kept`; 4 mutants red |
| UX3-5 | (review 2, M3) `Array.from(items, mapFn)`: `mapFn` lowered as a callback (`args_py(.., Some(1), ..)`): an inline arrow or a module function by name, called with as many of `(value, index)` as it declares; another value is refused at compile time. J103-UX2's refused twin (`Array.from([1], 5 as unknown as () => number)`, refused when called) is now that compile-time refusal: the test was changed for it | emitter change | `array_from_calls_its_map_fn_as_js_does` (+`_compiled`; 15 shapes, Node's lines in `fixtures/array_from/node.out`), `array_from_refuses_a_map_fn_that_is_a_value`, `j103_ux2_e4_twins_stay_refused`; 1 mutant red |
| UX3-6 | (review 2, M4) `_js_left_running` drops, without refusing, tasks that are all quiet (`_js_quiet`: a host's coroutine, a member only of settled combinators, no `.then` on it; the boundary's loop books members and reactions in `_js_members` / `_js_reacted`); `_js_unobserved` watches a pending promise under a boundary (`_JsLate` into the loop's `_js_rejected`, read by `_js_rejected_late` when the kept call settles) and refuses it at the throw on a host's loop with `_JS_UNOBSERVED_PENDING`; `_JS_UNOBSERVED` no longer says "pending". J103-UX's `pending` case (a promise still running at the crossing) is now refused as work left running: the test was changed for it | runtime change | `left_running_answers_as_node_or_refuses_truly` (+`_compiled`; 11 cases, Node's exit codes pinned: 5 answer as Node, 3 of them refused at 912fc112 (the two the review names and a `Promise.all` that rejects beside a timer); 2 refused where Node exits 1; 4 refused where Node runs generated code after the caller resumed); `tests/j103_ux.rs` sentence and case; 4 mutants red |
| UX3-7 | (review 2, M5) `translate_regex` follows each open group's least width (`RegexWidth`) and refuses: a group under a quantifier that is not an exact count, of least width 0, that is or holds a capture (`REGEX_EMPTY_CAPTURE`); one with no capture in which an empty match is tried before a longer one (`REGEX_EMPTY_REPEAT`: an alternative that can be empty before one that can be more, a lazy repeat that can take nothing); a capture group inside a group repeated more than once (`REGEX_CAPTURE_REPEATED`; also under a `{${n}}` count). The reviewer's grid: 687 functions accepted (was 699), 22,671 calls, 0 differ (was 201 of 23,067); his capture grid: 18 accepted (was 180), 594 calls, 0 differ (was 1,662 of 5,940); a random grid of 5,388 patterns: 1,774 accepted, 31,932 calls, 0 differ. Product: 259 literals, 0 refused (one, `factfile.ts:717`, has an empty-able repeat whose empty match comes last) | emitter change, 0 product modules | `regex_empty_iterations_and_repeated_captures_are_refused` (20 literals, 3 templates), `regex_repeats_that_stay_accepted_answer_as_node` (12 literals x 16 subjects against Node); 6 mutants red |
| UX3-8 | (review 2, minor) a boundary called on a running loop's thread polls while it blocks (`_js_run_sync_stalled`, every 0.25 s): the caller's loop holds a thread hand-off newer than the block and the private loop has nothing ready, no timer, no descriptor and no `run_in_executor` job in flight (`_js_jobs_run_in_executor` counts them) for `_JS_RUN_SYNC_STALL[0]` = 10 s: the kept tasks are cancelled and `_JS_RUN_SYNC_DEADLOCK` raised. Row `module` matching: `host::path_ends` (the same path, or ending at a `/`) at `host.rs` `kept_adapter`, `adapters.rs` `ending`, and five sites of `lib.rs` | runtime change; compiler change, 0 product modules | `boundary_stalled_on_its_callers_loop_is_refused_in_bounded_time` (+`_compiled`; the bound set to 0.5 s; an executor job and a timer beside an unrelated hand-off still answer), `row_module_matches_a_path_component`; red at 912fc112: the reviewer's `loopthreadsafe` probe hangs (timeout), `io.ts` rows named `src/radio.ts`; 4 mutants red (one by hanging) |
| UX3-9 | not done: an untyped read of `exec` / `test` on a `g` regex still answers `undefined`; a `Set` / `Map` member added by `Array.from`'s mapFn is not visited (the for-of limit); the keyword-argument `TypeError` wording differs between pure and compiled. On a host's loop the order of two host completions due in one turn is the host loop's, a host adapter's own continuation is not held back, and a promise a throw leaves pending is refused at the throw (SUBSET.md) | documented limit | none |
