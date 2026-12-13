# Porting CPython behaviour to Node

`runtime-ts/` is a second implementation of the MCP server, in TypeScript, that shares a
memory store with the Python one. This is the maintenance manual for it: what was ported by
hand, why the obvious library was rejected, and which behaviours must never drift.

For how to verify any of it, see [conformance.md](conformance.md). For how to run the
package, see [`runtime-ts/README.md`](../runtime-ts/README.md).

## The bar, and why it is this high

The store on this machine holds real facts written by CPython and PyYAML. Both servers read
and write it. A port that "basically" round-trips a fact corrupts it on the first save,
silently, in a file the user believes is theirs.

So the rule is: **the two runtimes emit the same bytes, and every place they do not is a
written ruling with a measured reason.** Never an accident found later.

## What the port actually covers

The behavioural closure was measured with `sys.settrace`, not guessed from imports: **545
executable statements across 7 modules**. The AST import closure is 8,396 lines across 20
modules, but most of that arrives through `__init__` re-exports and never executes.
`client.py` and `memory/divergence.py` execute **zero** call-time lines on the MCP path.

Two earlier estimates were wrong — ~1,846 lines and ~3,700 lines — both from reading imports
instead of running the code. If you need this number again, measure it again.

```
src/memory/pyfs.ts        the CPython os/pathlib syscall seam
src/pyjsonschema.ts       the validator, including best_match
src/memory/pyyaml.ts      the PyYAML 6.0.3 emitter and SafeConstructor
src/memory/store.ts       MemoryStore
src/pyjson.ts             CPython's json, both dump and raw_decode
src/memory/layers.ts      store binding and the layered walk
src/memory/factfile.ts    the fact codec
src/contract.ts           contract loading and schema_error
src/memory/component.ts   Memory
src/memory/dream.ts       the cross-layer consolidation pass (dream.py)
src/shiftwork.ts          clock_in / clock_out / status
src/mcp/*                 server, identity, arg coercion, transport, SDK JSON
src/pyargparse.ts         argparse's help, usage, errors and parse rules; textwrap
```

## `argparse` and `textwrap`, ported by hand

`cli.ts` used to carry one hardcoded `USAGE` string and a `switch` over whole argv tokens.
`tools/conformance/suites/cli.mjs` — the first thing in the repository ever to run the Node
CLI as a PROCESS — found four defects in it at once: the help went to **stderr** and was one
line where CPython puts 678 bytes on **stdout**, the constant had already gone stale (no
`[--assets-root]`), `--store=/path` exited 2 against a reference that accepts it, and
`--inde` did not abbreviate. `src/pyargparse.ts` replaces all of it: there is no literal
usage string anywhere in the runtime, only a `ParserSpec` in `cli.ts` that the formatter
renders at whatever width `shutil.get_terminal_size()` would have reported.

The formatter is 3.12's. CPython 3.13 rewrote how a usage line wraps (a mutually exclusive group
may now break across lines) and how `invalid choice` lists the choices (CPython 3.11.15 lists
them with reprs too), so on every interpreter the Python CLIs parse with 3.12.13's own
`argparse`, vendored verbatim as `bantamkit/_argparse312.py` (`stdlib312.argparse`, J90-P8F), and
every `-h` stays the one this port renders.

**`textwrap` had to be written.** `grep -rln 'textwrap\|wrap('` over `runtime-ts/src/`
returned nothing and Node has no stdlib equivalent, so `wrap`/`fill` are a port of
`TextWrapper`, not a call into one.

**`break_on_hyphens` IS implemented, and the decision was a measurement.** Sweeping every
width from 5 to 300 against `textwrap.wrap` with the flag on and off: it changes this help
text at help widths 27–31 and description widths 34–39 (plus everything below 18). Those are
reachable from an ordinary `COLUMNS` — 53 through 57, and 36 through 41 — not only at the
absurd widths the 11-column floor allows. The conformance matrix (60/80/105/106/200, and 80
by no-tty fallback) reaches **none** of them, so `runtime-ts/test/cli-surface.test.mjs` pins
four extra widths measured out of CPython: 15 and 20 (where the usage line takes the
long-prog branch and `_handle_long_word` breaks `project-store` at its hyphen), 38 (the
description splits at `per-`) and 55 (an option's help splits at `project-`).

**A coverage gap in the suite, named rather than hidden.** `_max_help_position` is
`min(24, max(width - 20, 4))` and it evaluates to 24 at every width the conformance matrix
uses. Mutating it to a hardcoded `24` leaves `--suite cli` at **0 failures**; only the three
narrow widths in `cli-surface.test.mjs` catch it. The conformance matrix cannot see that
constant move.

**NOT PORTED**, because these parsers cannot reach them and an unmeasured port is a
liability. This list is **shorter than it used to be**, and the reason is the second CLI:
`bantamkit-memory` is a subparsers tree with five commands, a required subcommand, a `type=`
that raises `ArgumentTypeError` and a positional under `restore`, so `consume_positionals`,
`_match_arguments_partial`, `_get_nargs_pattern`, `_check_value` and the `required_actions`
sweep were all written against the running CPython and ARE here now — this paragraph named
every one of them as absent. Re-derived against the `NOT PORTED` markers in
`src/pyargparse.ts`, what is still out is:

- every `nargs` outside the three `_getNargsPattern` names. `None` (a `store` or a
  positional), `0` (`store_true` and `help`) and `PARSER` are declared; `?`, `*`, `+`,
  `REMAINDER`, `SUPPRESS` and an integer count are not.
- `choices` on anything but a subparsers action — `_check_value` exists only on the arm that
  turns a bad subcommand into `invalid choice: …`.
- `required=` as a DECLARED field. Required-ness is a predicate here: every positional is
  required (`nargs=None`, and the one subparsers action is `add_subparsers(required=True)`)
  and no optional is. A future `required=True` on an optional, or a subparsers action
  without it, wants a field rather than the predicate.
- required mutually exclusive groups (`one of the arguments … is required`), and in
  `_format_actions_usage` the arm that strips the outer `[]` off a positional INSIDE a group.
- the `SUPPRESS` arm of `_format_actions_usage` (drop the action and the `|` beside it).
- `fromfile_prefix_chars`.
- `parse_intermixed_args`.
- in `textwrap`: `initial_indent`/`subsequent_indent` (argparse's only `fill` call sits at
  indent 0), `expand_tabs` and `replace_whitespace`, `fix_sentence_endings`, and
  `max_lines`/`placeholder`. Both `wrap` callers pre-normalise with argparse's own
  `re.compile(r'\s+', re.ASCII)`, so no tab or newline can reach the wrapper.

**Two divergences that are latent, not observable today.** `textwrap.wordsep_re` uses `\w`
and `[^\d\W]`, which are Unicode in Python and ASCII in JavaScript; every string in this
help text is ASCII, so nothing differs, and a non-ASCII help string would be a new
measurement. And **`options:` is interpreter-dependent**: 3.10+ prints `options:`, 3.9 and
earlier print `optional arguments:`. The port matches the pinned 3.12.13, so a 3.9 CI would
turn the `cli` suite red on the section heading — that would be a ruling, not a code change.

## Four libraries rejected, and what replaced them

### PyYAML's emitter — `js-yaml` cannot do it

35 of the 65 live fact files carry PyYAML's 80-column plain-scalar wrap, and **no `js-yaml`
option reproduces it.** The rule is not "break at 80":

> At a run of **exactly one** space, if `column` is **already** greater than 80 — checked
> *after* the preceding word is written — swap the space for a line break plus a two-space
> indent. A run of two or more spaces never splits. Columns are counted in **codepoints**.

Also ported: `SafeConstructor` for `bool` / `int` / `float` / `timestamp`. The `merge`,
`value` and `yaml` buckets raise.

Quoting is narrower than it looks. Only a **leading** `'` forces a quoted scalar — `it's`
emits plain. A `\n` produces a multi-line **single**-quoted scalar, not a double-quoted one.

### CPython's `json` — `JSON.stringify` is a different function

- `ensure_ascii=True` escapes `[^ -~]`. `DEL` escapes; `/` does not.
- With `indent=2` the item separator is `,` with **no trailing space**. The familiar
  `", "` / `": "` pair is the `indent=None` form.
- `json.loads` refuses a leading BOM by name —
  `Unexpected UTF-8 BOM (decode using utf-8-sig)` — while `raw_decode` has no such check and
  reports `Expecting value`. Both behaviours are ported, separately.

### `jsonschema`'s `best_match` — the descent inverts

`best_match(iter_errors(...))` returns a single error chosen by a relevance heuristic, and
the descent **inverts** preference via `heapq.nsmallest`, so inside `anyOf` / `oneOf` the
**deepest** child wins. A straightforward "most relevant error" implementation picks the
wrong one.

`checkSchema` runs **before** validation, as `jsonschema.validate` does. It is the keyword
*shape table* applied recursively and **gated by dialect** — deliberately not the metaschema,
which is several documents wired together across resources, and one resource is all this
validator resolves. Measured over 50 malformed schemas: 50/50 refuse on both sides; and over 28
dialect-gated shapes, each refused under the dialect that knows the keyword and answered under
one that does not (`check_schema/gated` in `tools/conformance/suites/validate.mjs`).

**The dialect is read from `$schema`** (job65, #126), as `validator_for` reads it: drafts 4, 6,
7, 2019-09 and 2020-12 each get their own keyword table and type checker, the URI is normalised
the way `_utils.URIDict` normalises it (an unknown URI, like no `$schema`, is 2020-12), and a
subschema re-dispatches on its own `$schema` as `Validator.evolve` does. Draft 3 is the one
dialect BOTH runtimes refuse, with one sentence — a narrowing of the reference library, not a
divergence between the two runtimes, and `contract.py` applies it before `jsonschema.validate`
so the Python half says the same words.

**`$ref` resolves inside the one resource a caller schema is** (job65, #125): `#`, a JSON
pointer and a plain-name `$anchor`/`$dynamicAnchor` all resolve against the root document, and
`unevaluatedItems`/`unevaluatedProperties` carry both walkers (`_utils` for 2020-12,
`_legacy_keywords` for 2019-09). What is NOT resolved is a second resource: a reference with a
scheme, host, path or query, or an embedded `$id` (`id` under draft 4) beside any reference, is
refused **before** validation with one sentence both runtimes print, answered as
`{valid: false, feedback}` rather than raised. The Python side narrows itself to the same rule
in `contract._unsupported_schema`, eagerly — the reference would resolve an unreached remote
`$ref` lazily and answer `valid`, and that is the price paid for the two never disagreeing. A
pointer to nowhere or an unknown anchor stays lazy on both sides (`referencing`'s
`PointerToNowhere`/`NoSuchAnchor`, caught and answered as the same sentence). Until job65 the
port RAISED on `$ref`, `$dynamicRef`, `$recursiveRef` and `unevaluated*`, and the suite carried
`ruling: $ref is not resolved`; that ruling is now the non-ruled case `$ref into #/$defs resolves
on both sides`, and the whole surface is the `drafts/` matrix.

**`pattern` is Python's `re`, on both sides** (job65, #131). `{"pattern": "("}` compiles
eagerly, as the metaschema's `"format": "regex"` makes the reference do, and from draft 6 a
`patternProperties` key does too. Until job65 the port compiled with `RegExp` (`u`, then a silent
non-`u` fallback that read `\Z` as a literal `Z`), which disagreed on 5 of 5 of the issue's
probes and was carried as two rulings. Now `pyjsonschema.translatePyPattern` parses `re._parser`'s
grammar and re-emits a `v`-mode RegExp whose every construct means what it means in `re`: `\d`
is `\p{Nd}`, `\w` is `[\p{L}\p{N}_]`, `\s` is the 29 codepoints `str.isspace()` names, `\b`/`\B`
are look-arounds over that `\w` (`\B` never matches the empty string — CPython 3.11-3.13; 3.14
changed it), `.` is `[^\n]`, `$` is `(?=\n?$)`, `\A`/`\Z` are the ends, `{,n}` and a `{` that is
not a repeat are what `re` reads them as. Measured over every codepoint, the three classes are
equal except for what Unicode 16 assigned after the reference's Unicode 15 (5,004 for `\w`, 80
for `\d`). Constructs with no faithful translation — inline flags (`(?u)` alone is the default
and passes), look-behind, backreferences, atomic groups, possessive quantifiers, conditional
groups and `\N{...}` — are refused by BOTH runtimes before validation with one sentence,
answered as `{valid: false, feedback}`; `contract._pattern_unsupported` finds them in
`re._parser`'s tree. A narrowing of the reference, not a divergence between the runtimes, so no
row in the table below. Measured: 80,000 random patterns over 36 strings, 0 disagreements on
refused-by-`re` / refused-as-unsupported / the search bit per string; the suite carries a seeded
4,000 of them as `pattern/dialect/*`.

**A document's patterns share a 500 ms budget** (job65, #132): past it the answer is one
sentence on both sides. The port stops a running search with `vm`'s timeout, so the event loop
is blocked for at most the budget; the reference runs each search in a long-lived
`python -I -S` child it can kill, because `re` holds the GIL for a whole search and no thread
can interrupt it. Which side times out first on a borderline pattern is machine-dependent; a
pattern that backtracks catastrophically times out on both.

### CPython's `listsort` — recall's tie-break can raise

`recall` sorts by `(score, name)`. With a non-string name the comparison **raises**, and
*which pair the sort probes first* decides which sentence comes out. So `count_run` and
`binarysort` are ported over `tuplerichcompare` — `==` down the tuple, `<` only at the first
position that differs.

Pinned by 50,000 seeded lists, `n` from 2 to 300: CPython's `sorted` raises on **45,629** of
them, and the port reproduces the order or the sentence for **50,000 of 50,000**.

Two shortcuts were tried and refuted. "Raise if any equal-score pair is incomparable" makes
the right *decision* 20,000/20,000 but the wrong *sentence* 1,087/30,000. "Just call `<` where
the scores tie" raises `'NoneType' and 'NoneType'` where CPython answers an order.

The order is 3.12's. CPython 3.13 relaxed `count_run` (gh-116554), so its own `sorted` now probes
other pairs first; the Python store sorts with the compiled `sort_scored`, the same spelled-out
listsort, so both runtimes still answer 3.12's order on 3.13 and 3.14, and the 50,000-list case
is armed against a 3.11/3.12 reference only (J90-P8F).

## `ex-flow`: a fifth library, evaluated and rejected

The four above are CPython facilities with no usable JS equivalent. `ex-flow` (with
`exsorted`, its topological sort) is the opposite case and belongs here for the opposite
reason: it is a Node library that would have worked, and was rejected anyway.

**What it would have bought.** `workplan.ts` is a Kahn batcher — group the nodes with no
unsatisfied dependency, emit them, repeat. `ex-flow`/`exsorted` do that, and taking them
would have removed on the order of a hundred hand-written lines from `runtime-ts`.

**Why it was rejected.** `runtime-ts` carries **exactly one runtime dependency**,
`@modelcontextprotocol/sdk`. That is not a style preference; it is load-bearing, and three
rows of [Where the two runtimes deliberately differ](#where-the-two-runtimes-deliberately-differ)
cite it *by name* as the reason the port refuses a format the reference reads:

- **pdf, doc and rtf on Node** — "No runtime dependency is allowed into `runtime-ts` (one
  runtime dep, `package.json`), so the pdf side is a PORT and not an install".
- **bzip2 and lzma zip members on Node** — "`runtime-ts` may carry no runtime dependency
  beyond the one in `package.json`", which is why method 12 and method 14 are refused by
  member, method number and name rather than decompressed.
- **a bzip2 `xl/styles.xml` that carries date formats** — the same sentence again, which is
  why the port hands back a workbook whose `46235` it cannot explain.

Those three rows tell a user their document is refused *on principle*. Adding a graph
library to save a hundred lines of arithmetic would have spent that principle on the
cheapest thing in the repo to write by hand, and every one of those three refusals would
have become an excuse. The dependency count is the argument; the argument is worth more
than the lines.

**So `ex-flow` is the SPECIFICATION, not the dependency.** Both `workplan.py` and
`workplan.ts` were written by hand against its semantics — batch k holds every node whose
dependencies all appear in batches below k; order inside a batch is priority descending,
then declaration order; empty input is an answer, not a refusal — and the two are held to
each other by the `workplan` conformance suite rather than to a package on npm.

**And this is deliberately NOT a row in the divergence table.** Nothing here differs.
`workplan.py` and `workplan.ts` were compared over the whole `.shiftwork/` corpus and every
differential case passed on the suite's first run; a `ruling:` case would assert a
difference that does not exist, which is the one thing a ruling must never do. Route B — two
independent hand-written implementations — is the argument, and since the `workplan` suite
landed it is an argument with a gate behind it instead of a claim.

**One honestly unmeasured edge, named rather than hidden.** `planNodes` in
`runtime-ts/src/mcp/server.ts` documents two places where JS's dynamic typing and CPython's
part company on input the tool's schema does not admit: a `nodes` array mixing `5` and
`"5"`, and a non-numeric `priority`. They are **not** ruled and **not** gated — pinning them
would need a refusal corpus and a decision about whether the two runtimes are even required
to agree there. Until someone takes that decision they are a gap named in a comment, not a
divergence, and they are not a row here.

## `PyScalar`: what a `Fact` field holds

YAML frontmatter is not typed by the schema, so `description: 2026` gives Python an `int`.
The port originally refused such a file — which bricked the **whole store** for Node while
Python served it fine, for 13 of 17 scalar shapes.

A field now holds:

- a JS `string` when PyYAML resolves `str`
- `null` for `null`
- otherwise a frozen **`PyScalar`** carrying six observable things: the tag,
  `type(v).__name__`, `str(v)`, `safe_dump`'s spelling, `bool(v)`, and what `<` orders on.

**Two spellings and not one number**, because they part: `True`/`true`, `inf`/`.inf`,
`1e+50`/`1.0e+50`.

Nine places render a field, and all nine were found by making the corpus red rather than by
reading: `_index_line`, `_fact_path`, `_tokens` in both the duplicate gate and the recall
score, the recall tie-break, `created or _mtime_date(path)` truthiness, `list(links or [])`
truthiness *and* iterability, `_write_fact`'s `safe_dump` bytes, `component._format`, and the
layered `seen` set — which is Python `hash`/`==`, not `str`.

Helpers: `pyText`, `pyHashKey`, `pyEqualValue`, `pyCompareLt`.

Not every shape is representable. Three YAML **scanner** questions the codec has no scanner
for are ruled to differ, and `!` is filed alone because it is the one where **CPython answers
`None` and the port refuses**; `&`, `*`, `<<` and `=` refuse on both sides with different
words.

**#120 (job65): hand-edited YAML is read as PyYAML reads it, or refused by name — never
guessed.** Block scalars (`|`, `>`, every chomping and indentation indicator, PyYAML's own
folding rule) and one-line flow sequences of scalars (`links: [a, b]`) are now READ, and the
bytes a recall stamps back are PyYAML's. Before, `description: |` was read as the text
`| hand edited block` and stamped back to disk that way, and `[a, b]` refused the whole store.
Every other indicator at the start of a value (`` & * ! % @ ` { } ] , ``, `? `, `- `), a nested or
multi-line flow sequence, and a tab in a plain scalar RAISE a named `FactParseError`. Where
PyYAML reads one of those (an anchor, `!!str`, a flow mapping, `[a, [b]]`, `[a: b]`, a flow
sequence over two lines) the port refusing is the deliberate difference in the row below.
**Corrected J89-1F:** the tab is refused by PyYAML's PURE-PYTHON scanner (`yaml.SafeLoader`),
which is what "PyYAML rejects it too" in the codec's sentence means; **libyaml does not refuse
it** (`CSafeLoader` reads `a\tb` as `'a\tb'` and a trailing tab as nothing, PyYAML 6.0.3), and
runtime-py's fact read falls back to libyaml when it is installed (`factcodec._pyyaml_load`), so
there a fact holding one is READ by the reference and refused by the port. (**J103-B1:** `_pyyaml_load` is gone; runtime-py refuses it as Node does.) Measured J89-1F on
this machine (libyaml present). **J89-2 (the orchestrator's ruling): the refusal is the owner-ruled
`node-refuses` class and stays; only the false clause of its sentence changed**, to `… PyYAML's
pure-Python scanner rejects it too: <line>` (`factfile.ts`, `_generated/factfile.py` regenerated;
no case pinned the old words).

Surprises worth keeping: `1e+17` is a **`str`**, not a float — PyYAML's float regex needs a
`.` before the exponent. So are `00:00` and `y`.

## The syscall seam

`src/memory/pyfs.ts` exists so the rest of the port can call something shaped like `os` and
`pathlib` and get CPython's answers.

- **The errno three-way** in `store._listing` is keyed on `os.path.lexists`, deliberately not
  on an errno.
- **libuv's numbering is not CPython's.** `ENOENT` arrives from Node as `-4058` on Windows.
  Key on `os.constants.errno[code]`, never on the raw number.
- **`%r`, not `%s`.** `OSError.__str__` uses `repr` for the filename, so
  `[Errno 2] No such file or directory: "/a/it's.md"` — double quotes, because the path
  contains an apostrophe. `os.replace` prints **both** names; `filename2` is not decoration.
- **A dangling symlink is one shape on POSIX and two on Windows.** `symlink_to(t)` makes a
  FILE reparse point → `NotADirectoryError`, errno 20, winerror 267.
  `symlink_to(t, target_is_directory=True)` makes a DIR reparse point → `FileNotFoundError`,
  errno 2, winerror 3. POSIX collapses both to the second. A test that builds the wrong shape
  passes for the wrong reason. **libuv does not reproduce the first shape**: it opens the
  reparse point itself and reports `ENOENT` where `FindFirstFileW(p + "\\*")` reports
  `ERROR_DIRECTORY`, so `pyScandirNames` restates the shape before rendering the sentence.
- **`OSError.__str__` prints `[WinError %d]` when `winerror` is set,** and only calls through
  the WIN32 API set it. `open()` goes through the C runtime and keeps `[Errno %d]` with the
  UCRT's own wording — which is not glibc's, and not libuv's errno either: opening a
  directory is `EACCES` there where libuv says `EISDIR`.
- **libuv threw the Win32 number away.** `ERROR_FILE_NOT_FOUND` (2), `ERROR_PATH_NOT_FOUND`
  (3) and `ERROR_INVALID_NAME` (123) all arrive as one `ENOENT`, so which one CPython would
  have carried has to be RE-DERIVED from which component is missing and whether any
  component holds a character Win32 forbids. See `winerrorFor` in `pyfs.ts`.
- **`PureWindowsPath` is not `PurePosixPath` with backslashes.** `//a/b` is a share whose
  whole text is the drive and which has NO parents, `///a` is relative (pathlib's test is a
  SUBSTRING test and `'' in '?.'` is True), and `ntpath.isabs` disagrees with
  `PureWindowsPath.is_absolute` by design. All of it is pure algebra CPython computes
  identically on every OS, so keep it in flavour-explicit functions and drive them against
  `ntpath` from a laptop rather than from a runner.
- **`realpathSync` does not expand 8.3 short names**; only `realpathSync.native` does.
- One UTF-8 decoder in the package, with `ignoreBOM: true`, in `pyDecodeUtf8`. A leading BOM is kept as U+FEFF, as CPython keeps it, so a BOM'd JSON file is refused where Python refuses it (the #207 sidecar and term cache since J72-31). The fatal `TextDecoder` answers first and the CPython-message validator runs only on a refusal: the two accept the same bytes, checked over 64,028,929 inputs.

## Where the two runtimes deliberately differ

| | reason |
|---|---|
| `build_id` | hashes the executing tree; two runtimes, two trees. `assets_digest` **is** identical (read it off `build_identity` on either server, or `_assets_fingerprint()`; this row no longer quotes a digest, because each of the three it carried — `sha256:b03141bf…` at #75, `d47dcf4b…` over 87 files, `9e66e89a…` over 93 — went stale by the same route: the pack changed and the row did not; job67 J67-9) and that is the one that matters — but only because both walks now EXCLUDE `__pycache__`. That is a precondition, not a given: the pack ships eleven `.py` fixtures, `pip install` byte-compiles them, and on the published 0.27.0 artifacts the wheel answered `sha256:fa8372f6…` over 98 files against npm's `sha256:d47dcf4b…` over 87 while this row already claimed they were identical. Gated per side by `build_identity: a __pycache__ does not move assets_digest` in `tools/conformance/suites/wire.mjs` — per side, because pointed at one polluted pack both runtimes moved together and the cross-runtime comparison stayed green. |
| `build_identity`'s `compiled` (#316 G4, J90-P8) | **one field, each runtime's own answer, in one shape.** The Python release ships a mypyc platform wheel and a pure wheel built from the same `.py` files, so `code_digest` and `build_id` are one value for both and `compiled` is what tells them apart: `mypyc (36 compiled, 1 interpreted)` or `none (0 compiled, 37 interpreted)` (23 and 24 until #316 G5 added two modules, 25 and 26 until #316 G6 added eleven), counted from where each `bantamkit._generated` module was loaded. The Node runtime has no compiled build and answers `not applicable (the Node runtime runs JavaScript; it has no compiled build)` — a string, not `{unavailable}`, because nothing failed to be derived. The values sit inside the `identity` session `wire` already rules un-comparable as a whole; what both must agree on, the `<kind> (<detail>)` string shape and its absence from `unavailable`, is compared unruled (`build_identity: both answer compiled as one ...`), and each side is held to its own allowed values by a per-side case. |
| the event log's build identity | **not a difference — an omission, for this reason.** A `build_id` hashes the executing tree and the two runtimes are two trees (row above), so no build identity is a field in an event-log record at all; the `build_identity` record carries the COUNT of underivable fields instead. Same for `sessionId` (the server cannot observe it), pids and absolute paths. See [eventlog.md](eventlog.md). |
| the YAML scanner cases | the codec has no scanner; 5 shapes ruled, `!` filed alone. **#120 adds 8:** an anchor, `!!str`, a flow mapping, an empty flow mapping, a nested flow sequence, a flow-sequence pair, a flow sequence over two lines and an anchored sequence item are READ by PyYAML and REFUSED by the port with a named `FactParseError` — reading them means porting the scanner, anchors and the composer. A refusal names the file and writes nothing, which is the point: the plain-text guess it replaced was stamped back to disk. Ruled in `tools/conformance/suites/codec.mjs` as `ruling: #120 node refuses where python reads: …`, with the refusal-bit companions as per-side literals (`#120 per side: the ruled inputs — python reads every one` / `— node refuses every one, with a named FactParseError`), because the two bits DIFFER and a side-to-side bit could never be green. Teeth: forcing the ruled answers equal reddened all 8 as `STALE RULING`; dropping `&` from the refused set left every ruling green and reddened the node literal (1 failure). **job67 (J67-3), user ruling 2026-10-15 on #120's remainder: these eight are the FINAL answer** — the PyYAML scanner is not ported, and the refusal is by name. What the ruling changed is what a refusal COSTS: a `memory_save` on Node no longer refuses the whole store because one fact file is one of these shapes. Both runtimes' `save` now skip any fact file they cannot read, name it (`SaveResult.skipped`, and a closing paragraph on the reply: `N fact file(s) could not be read and was/were skipped; the duplicate check read every other fact:` + `[project] <the store's sentence>`), and land; the one file a save never skips is the one it would WRITE (`<sentence>; saving '<name>' would overwrite that file, so nothing was saved -- repair it or move it out of facts/ first`). So over a store holding an anchored fact the save lands on both sides, Python reads the fact and Node names it skipped, and the `index.md` each rebuilds differs by that one line — ruled in `tools/conformance/suites/store.mjs` as `ruling: #120 save past a file only python reads — the answers`, with the refusal bit (`— the save lands on both sides`) and the written fact's bytes compared unruled and each side's skip pinned as a literal. Blank lines, lines of spaces and comment lines inside a block sequence — and `links: ` / `links: # c` before one — were NOT a ruled shape to keep: they are READ now, as PyYAML reads them, compared in `codec.mjs` as read-alike cases and a second 1500-frontmatter seeded corpus where node must neither guess nor refuse. **Since #315 (J86-3) runtime-py's store reads through the code compiled from the port's own `factfile.ts` first** (*Generated modules*), and that code refuses these eight shapes by the same names; `memory/factcodec.py` then reads the file with `yaml.safe_load`, exactly as before, so python still reads every one and this row's answers are unchanged (`ts2py-codec`'s `node-refuses` class: runtime-py reads each, `py=before` holds it equal to the pre-#315 read). **J103-B1 (owner ruling R5, 2026-12-11): the fallback is gone, so runtime-py REFUSES these eight with the codec's sentence, as Node does.** The `ruling: #120 node refuses where python reads` cases are now `J103-B1 #120 both refuse, in the codec's sentence: …` (Node against runtime-py as it ships, `codec_ref.py` `runtime_parse`), unruled; the store's `ruling: #120 save past a file only python reads` is now `J103-B1 #120 save past a file the codec refuses (an anchor) …`, both sides pinned to the skip (*J103-B1: the PyYAML fallback dropped*, below). |
| the grants config (`config.yaml`) over a document outside the port reader's language (J89-5b) | **RETIRED (J103-B2, owner ruling R5, 2026-12-11): both runtimes read the config with the reader compiled from `grantconfig.ts`; each of the 48 documents is an enforced equality (`J103-B2 config family, one reader: <document>`) with a literal of every answer per side, and the scanner-diagnostics case is compared with a literal too.** Python moved on all 48 (28 granted before and are refused now, 4 refused before and are granted now, the rest refused in other words); Node moved on one, the raw NUL grant (*J103-B2*, below). WAS: **Python reads it with PyYAML; Node with its own reduced reader, and the two may grant and refuse differently.** The orchestrator's ruling on J89-5's stop (option b), after the owner's #315 ruling for fact files: `memory/layers` is generated, and the config read stays on `yaml.safe_load` on the Python side (the `firstTokenTab` / `parseConfigDocument` adapters; Node's reader is `runtime-ts/src/memory/grantconfig.ts`). That reader implements no tag, anchor, alias, merge key, directive, second document, document end, flow mapping, escape, block scalar or flow sequence over lines, and refuses (or reads literally) what it does not implement; matching would mean porting PyYAML's scanner and composer. J89-5 found the first: `extra_stores: &a [g]` is a grant on Python and `extra_stores must be a list of paths` on Node. J89-5b's scan found 41 in the family (28 where Python grants and Node refuses, 13 where both refuse in different sentences). Each: a `RULED: config outside the reader's language — <document>` case in `tools/conformance/suites/recall-strings.mjs`, a non-ruled `J89-5b outcome bit per side: <document>` companion (the grant/refuse bit of each side against a literal, since a ruling only proves the two still differ) and the per-side literals `LITERAL: J89-5b python|node: load_grants over the config family, every answer`. The older `RULED: a config outside the reader's language, and PyYAML's scanner diagnostics` (the wording after the identical prefix) stands. **J89-5d added seven** (the orchestrator: a crash is a bug), documents where CPython raised out of `load_grants` what it never caught: an impossible implicit timestamp as a value, a key or a grant (`2001-02-30`, `25:00:00`), a 5,000-digit int, a decoded NUL in a grant and a flow sequence 1,000 deep. Python now refuses each with `invalid memory config <path>: <reason>`: CPython's own `str(e)` for a scalar PyYAML resolves but cannot construct, `the document is nested too deeply to read` past CPython's limit, and `extra_stores must be a list of paths` for a NUL (it names no path). Where Node grants (four) the outcome differs; where Node also refuses (the timestamp grant, the NUL, the deep sequence) the outcome bit agrees and the sentence differs. All seven carry the family's three pins (48 documents); see *The layers* and *J89-5d* under *Generated modules*. |
| the queries sidecar nested between Python's fixed limit of 512 and Node's stack (J89-5d, J89-5e) | **CLOSED by #316 J103-A3 (F11): Node's `parseJson` stops at the same 512 (`PARSE_JSON_DEPTH`, `runtime-ts/src/jsondepth.ts`), so both read a sidecar nested 513 deep as malformed; the ruled case is now the agreeing `sidecar/nested: F11 read of a sidecar nested 513 deep (past the one fixed limit of 512) — python against node`, with a per-side literal each; see *One fixed JSON depth*. The record below is the ruling as it stood.** Node read its well-formed entries; Python read it as malformed. `readSidecar` / `read_sidecar` (the `memory_queries` coverage, its missing list and write, `bantamkit_status`, recall's term rows) read through `parseJson`, the port of `json.loads`. Node's is a recursive descent whose limit is its stack: measured on macOS arm64, Node v26.13.0, past 1,562 nested lists cold and past 6,902 once V8 has optimised `parseJson` (binary searches over 40 warm-up rounds; it moves with tiering). CPython's `json.loads` has no one limit either (J89-5e, measured in Docker, `python:3.1x-slim`, default recursion limit 1,000): 3.11's C scanner is bounded by `sys.getrecursionlimit()` less the caller's frames (991 at the top level, 978-979 inside `parse_json` on the real MCP path, `memory_queries` / `memory_recall` / `bantamkit_status` in the AnyIO worker thread, 981 on the hook path), 3.12 reads to 9,997 (9,993 on the MCP path), 3.13 to 9,998 (9,994), and 3.14 has no fixed limit (20,000, the probe's ceiling). So J89-5d's answer, ruled at 8,500 on 3.12, was `[]` on 3.11 (the ruling went stale) and the band ran the other way between ~980 and 1,562. The orchestrator's rulings: Node's limit is an implementation limit, not a contract (J89-5d); a crash is a bug (J89-5d); Python's answer must not depend on the CPython version or its recursion limit (J89-5e). So the `parse_json` adapter reads at most **512** deep, a depth of its own below every supported CPython's on every user path, counted as `JSON.parse` nests (each array or object one level, the outermost included), and past it throws the RangeError `Maximum call stack size exceeded` Node throws past its stack, which the compiled `catch` sees (the depth is found by a non-recursive scan, `_json_too_deep`: the 513th opener counts only when the text before it is a well-formed prefix wanting a value there, so a text malformed earlier keeps `json.loads`'s own refusal; `RecursionError` stays mapped the same way as the backstop; the recursion limit is not raised). Between 512 and Node's cold limit the sides differ by ruling: Node reads and Python does not. From Node's stack on, both answer as no sidecar. Pinned in `--suite recall-queries`: `ruling: sidecar/nested — read of a sidecar nested 513 deep (between python's limit of 512 and node's stack)` (lists and objects) with a per-side literal each; the agreeing `sidecar/nested: J89-5e … nested 512 deep in lists|objects (python's limit)` cases, both reading, with per-side literals; and the agreeing `sidecar/nested: J89-5d …` cases at 8,500, 20,000 and 100,000 deep (read; coverage, the missing list and a write over a project sidecar 20,000 deep), each with per-side literals. The suite passes with a 3.11, a 3.12 and a 3.13 reference interpreter (`--python`). |
| a relative date counted in a Unicode 15.0 digit, on CPython 3.11 (J89-7, #316 G3) | **the interpreter's table, not the code.** CPython 3.11 reads UCD 14.0, so the 20 digits Unicode 15.0 added (Kawi U+11F50..U+11F59, Nag Mundari U+1E4F0..U+1E4F9) are not `\d` to its `re` and not digits to its `int()`; node's `pyRelativeScan` / `pyIntDigits` reproduce CPython 3.12's 15.0 table. `It landed 𑽓 days ago.` is unresolved on 3.11 and dated 2026-09-03 on node and on CPython 3.12-3.14, as main's hand-written dream did. Not lifted: matching would mean carrying a 15.0 table for `\d`, `\b` and `\w` in the adapter. Ruled in `--suite dream` as `J89-7 absolutise: a count in a Unicode 15.0 digit, python against node (UCD 14.0.0)` (an agreeing case from UCD 15.0), with a literal per side; the digit-count literal is keyed on the reported UCD version. See *Lowercase and digits on every supported CPython (#316 G3, J89-7)*. |
| the native memory mirror over a frontmatter only PyYAML reads (#228) | **RETIRED (J103-B1, owner ruling R5, 2026-12-11): both runtimes skip the file now; compared unruled, each side pinned to the skip.** WAS: **the reference mirrors the file; the port skips it as `frontmatter`.** The mirror (job74) parses a native fact file with each runtime's own frontmatter reader: `yaml.safe_load` on the reference, `parseFrontmatter` on the port. The port reads the language the store emits plus the hand-written shapes #120 and #219 added, and refuses everything else by name — the eight #120 shapes (a flow mapping such as `metadata: {type: user}`, an anchor, …), a block sequence indented under its key (`links:\n  - a`), and any list or mapping two levels down (the memory-keeper shape `metadata:\n  links:\n    - a`, measured in 2 of 460 real native files on this machine, 2026-10-22). PyYAML reads all of them, so the reference saves a fact the port logs as `mirror-skipped` / `frontmatter`. Agreeing would mean porting the scanner, which the user's #120 ruling of 2026-10-15 declines, or making the reference drop a fact it can read. Nothing is written into the native directory on either side and both exit 0 with nothing printed. Ruled in `tools/conformance/suites/hooks.mjs` as `native-mirror-ruled: a frontmatter only PyYAML reads — the outcomes` over three files (flow mapping, indented list, keeper shape); each side's answer is pinned as a literal (`— the reference mirrors every ruled shape` / `— the port skips every ruled shape as frontmatter`), because the two bits DIFFER and a side-to-side bit could never be green; and the half the ruling does not license — exit 0, nothing printed, the native directory untouched — is compared side to side and pinned per side. Every other mirror outcome J74-4 found different by running both hooks (CRLF, a `{}` frontmatter, a falsy or non-scalar description, realpath of a missing tail or another-case spelling) was FIXED to agree, not ruled. **#315 (J86-3) leaves the mirror on `yaml.safe_load`:** the store now reads generated-first with a PyYAML fallback (*Generated modules*), and over these shapes the fallback answers, so the store and the mirror on the reference both read them as before; the mirror itself was not routed through the generated codec, because generated-first would also move the two classes #315's ruling licenses for the store (`yaml11-breaks`, `pyyaml-refuses`) into the mirror's outcomes, which this row pins. |
| the hot index over a native fact only PyYAML reads (#228, J90-1F) | **RETIRED (J103-B1, owner ruling R5, 2026-12-11): both runtimes skip the file now; compared unruled, each side pinned to the skip.** WAS: **the reference indexes the file; the port skips it** (`HotIndex.skipped`, keyed by the file). The hot index's `"native"` kind reads a Claude Code auto-memory file with each runtime's own reader: `divergence.parse_fact` (`yaml.safe_load`) on the reference, `parseNative` (the codec's `parseFrontmatter`) on the port. Over the shapes #120 and the native-mirror row above leave to PyYAML (J90-1 pinned a flow mapping, `metadata: {type: user}`), the reference indexes the fact and the port names it skipped. This row extends the mirror row's licence to the index, for the reason the mirror row gives and one of its own: each side's hot index then holds exactly what that side's native mirror and recall read for the same file, so a user finds the fact on the runtime whose mirror read it and on neither runtime meets a fact the index promises and the reader cannot open. Agreeing would mean porting PyYAML's scanner (declined by #120's ruling of 2026-10-15) or making the reference index less than its own mirror reads. Ruled in `tools/conformance/suites/storage-index.mjs` (`lib/storage_j90.mjs`) as `ruling: #228 the hot index over a native fact only PyYAML reads (flow mapping) — docs and skips`; each side's outcome is pinned as a literal (`LITERAL: J90-1F #228 per side: … — python indexes it` / `— node skips it by file`), because the two bits DIFFER and a side-to-side bit could never be green; the half the ruling does not license — the block-mapping native fact beside it, indexed on both sides — is compared. Teeth: forcing node's answer to python's reddened the ruling (STALE) and the node literal; the reverse reddened the ruling and the python literal. Recall over native files on the reference already reads this way: the G3-generated native layer (`_generated/native.py`) reads each file through the `parse_native` adapter onto `divergence.parse_fact` and indexes through the hand-written `HotIndex`. **For #316 G4:** a generated `hotindex` must keep `parseNative` that same adapter, not the generated codec, or this row's python answer flips to the port's and the reference's index stops holding what its own mirror and recall read. |
| `MemoryStore.snapshot()` (Python only; J89-4b, #316 G3 U2) | **a Python-only API, kept by the shim, not a difference in any answer.** The pinned read set exists for ONE caller, `component.Memory.batch`, which `agent.py`'s loop (the Python eval agent, an unported module: no Node counterpart) enters around each assistant turn (RB-P1: a speculative save between two reads of one turn). `store.ts` deliberately omits it: the Node MCP server has no turn to pin. Since store.ts is generated it is hand-written in the shim (`bantamkit.memory.store`), built on the generated store: the pin is the generated `facts()` at entry, and while it holds the generated `candidates` answers it and `indexed` answers `null` (so `recall`, `lookup` and `pool` read the pin and `save` stays live), the same three moments `test_memory.py`'s snapshot cases pin. No `ruling:` case: no MCP tool, CLI or hook reaches it, so there is no Node answer to compare. |
| `storage.hotindex.no_gc()` (Python only; J90-2, #316 G4) | **a Python-only API, kept by the shim, not a difference in any answer.** A context manager that turns CPython's cyclic collector off for a block that only allocates (J68-5: a 5,000-fact head parsed, a scoring pass); `memory.store`, `memory.native` and the hot index's own reads used it. It tunes CPython's collector, which Node does not have, so `hotindex.ts` has no counterpart; since hotindex.ts is generated it is hand-written in the shim (`bantamkit.storage.hotindex`), and its callers (the store and native shims' `pool`) are unchanged. The generated index does not call it (the TypeScript cannot), so the parses it wrapped on main run with the collector on. No `ruling:` case: nothing it changes is an answer. |
| `Memory.setup()` and `Memory.batch()` (Python only; J89-6, #316 G3 U4) | **a Python-only API, kept by the shim, not a difference in any answer.** They are the only two consumers of `agent.py` (Layer 1, a Python-only library by the owner's ruling "keep it as Python"): `setup` registers `memory_save` / `memory_recall` / `memory_compact` on an `Agent`, adds `batch` as its batch scope and the `memory` skill as a system block; `batch` pins every WRITABLE layer's store with `snapshot()` (row above) for one assistant turn. `component.ts` deliberately omits both (its header says so: no MCP tool, CLI or hook reaches them), so since component.ts is generated they are hand-written in the shim (`bantamkit.memory.component`), on the generated facade: `batch` walks `_layers`, which are the shims of the very cores the generated component reads, so a pinned store pins what `recall` reads. Their callers (`agent.py`, `test_memory_component.py`'s agent cases, `tools/eval`) are unchanged. No `ruling:` case: there is no Node answer to compare. |
| `checkSchema` wording | 50 cases; both sides refuse, the sentences differ |
| accounting via `fromJs` | an integral float; the `parseJson` route is byte-identical |
| on Windows, CRLF | **no longer a difference.** N11 reversed it: the emitter builds LF text, the WRITER translates, and the budget still counts the LF text — which is what CPython does. See [conformance.md](conformance.md). |
| the memory CLI's `prog` | **NOT FORCED; EQUAL SINCE J103-A1 (2026-12-11, owner's 1.0.0 definition).** Both runtimes now print `bantamkit-memory`: `runtime-py/pyproject.toml` declares the `bantamkit-memory` console script (`bantamkit.memory.__main__:main`) beside `bantamkit-mcp`, as `runtime-ts/package.json` declares the same two `bin`s, and `_PROG` in `bantamkit/memory/__main__.py` is `bantamkit-memory` (Python moved; `python -m bantamkit.memory` still runs and prints the same prog, as `python -m bantamkit.mcpserver` prints `bantamkit-mcp`). The claim below that CPython "does not install" the console script was a packaging choice, not a platform fact. The usage line, every `…: error:` prefix, the wrap at every width, and the `try: … compact …` and `restore one with: …` lines are now byte-identical, and `tools/conformance/suites/memorycli.mjs` compares them with NO substitution: its 33 ruled cases (14 `…/stderr-raw`, 5 `…/w200/prog-line-raw`, 8 `…/remediation-line-raw`, 6 ruled `…/usage-block` cells) became enforced comparisons, merged into the unruled case over the same bytes, and the name is pinned per side by `…/w200/prog-line` and `<shape>/prog-named`. `docs/python-1.0.0-migration.md` rows 150-153. THE OLD DESCRIPTION, kept as the record: `python -m bantamkit.memory` against `bantamkit-memory`. There is no third spelling: the reference's prog is a Python `-m` invocation and a pure-npm install has no Python in it, while `bantamkit-memory` names a console script CPython does not install. It moves the usage line, every `…: error:` prefix, and the two remediation sentences that name a command the reader must type — `lint`'s `try: … compact …` and `compact`'s `restore one with: …`. It also moves the WRAP, because argparse's hanging indent is `len(prefix) + len(prog) + 1`: 10 columns apart at COLUMNS=80, and at COLUMNS=40 the two runtimes take different `_format_usage` branches outright. 24 ruled cases in `tools/conformance/suites/memorycli.mjs`, **all 24 PAIRED with an unruled case over the same bytes after the substitution** since 2026-08-25 — 19 against an unruled case over exactly the same region (13 `…/stderr-raw` against `…/stderr`, 2 `…/remediation-line-raw` against `…/remediation-line`, and each of the 4 `w80/usage-block` rulings against its `usage-block-compensated`, which re-runs the reference 10 columns wider and requires the wrapped blocks to match exactly), and 4 `w200/prog-line-raw` against the unruled `w200/usage-block` that covers that same line 1 with the substitution applied. **The 24th, `help-top/w40/usage-block`, got its companion on 2026-08-25** and this row previously said it could never have one. The reason given was that no compensation exists at 40, because the reference sits in argparse's FLAT branch there and widening it over-corrects an indent that no longer depends on `prog`. That overlooks what widening actually does: the branch test is `len(prefix) + len(prog) <= 0.75 * (COLUMNS - 2)`, and COLUMNS is the term the compensation changes — at 40 the reference needs 33 against an allowance of 28.5 and goes flat, at 40+10 it needs 33 against 36 and hangs. So at the compensated width BOTH sides are in the hanging branch, where the compensation is exact, and the blocks match byte for byte. The emission condition in the suite is now `ruling` rather than `width === 80`, which is the property that was wanted all along: a companion belongs wherever a ruling is. `BRANCH_SPLIT_RULING`'s SIBLING argument — at COLUMNS=40 the three sub-parser forms are unruled and byte-identical, their longer progs putting both runtimes in the flat branch, so the split is a BAND the top parser alone falls out of rather than a second rendering algorithm — still holds and is still worth keeping, but it now stands beside a gate instead of in place of one. |
| `tools/list` key order | **key order only; the content is compared with keys sorted and is identical.** `mcp` 2.0.0's outbound serializer reorders the tool entry and its `inputSchema` on the way out: `memory_compact`'s manifest says `type, properties` and the reference emits `properties, type`; `memory_save` and `memory_recall` say `type, required, properties` and arrive as `properties, required, type`; the other six already read `properties, [required,] type[, title]` and arrive unchanged. `Tool.input_schema` is a plain dict and `model_dump_json` was measured to preserve manifest order, so the reordering has no seam this package can reach; the port serves the manifest bytes as written. Ruled in `tools/conformance/suites/wire.mjs`: `tools/list: the reference reorders keys the port emits in manifest order` is the ruling over the raw frame, and beside it the unruled `advertisement: id 2` compares the same frame with keys sorted, so a port that changed a VALUE rather than an order still fails. |
| the `index-budget-low` remedy | **NOT FORCED; EQUAL SINCE J103-A1.** Both runtimes end the sentence `archive or shorten facts with `bantamkit-memory compact`.` (Python moved, `mcpserver.py`; migration row 154). `tools/conformance/suites/wire.mjs` compares `status-degraded: the remedy lines` with no substitution and no ruling, every `refMask: substituteMemoryProg` is gone, and `…: the command each side tells the operator to type` pins `bantamkit-memory compact` on both sides. `runtime-py/tests/test_status_surface.py::test_the_command_the_remedy_names_is_a_console_script_this_package_declares` holds the console script, as `runtime-ts/test/server.test.mjs` holds the `bin`. THE OLD DESCRIPTION, kept as the record: **the same substitution, one surface further out.** The degraded status report ends `archive or shorten facts with `…``, and `mcpserver.py` names `python -m bantamkit.memory compact` where `runtime-ts/src/mcp/status.ts` names `bantamkit-memory compact` — for the reason in the row above, and with no third spelling for the same reason. Printing the reference's command to someone holding an npx install is an instruction that cannot be followed. It is a LITERAL on both sides and not an import: neither MCP server imports its CLI module, so the coupling is held from OUTSIDE, by `runtime-py/tests/test_status_surface.py::test_the_index_remedy_names_the_command_this_install_actually_provides` and by `runtime-ts/test/server.test.mjs`'s degraded-report test, which reads `package.json`'s `bin` rather than spelling the name. Ruled in `tools/conformance/suites/wire.mjs`: `status-degraded: the remedy lines, raw` is the ruling, and it is a LIST, so a runtime that moved the report's copy and left the footer's alone fails it; beside it `…, after the one substitution` is unruled over the same sentences, and `…: the command each side tells the operator to type` pins the two literals. Changing either sentence alone reddens the run; making them equal fails as a stale ruling. |
| pdf, doc and rtf on Node | **the port identifies the three kinds and refuses them by name; the reference reads them.** `docread.py` reads PDF through `bantamkit.pdfread` (stdlib, written for this program) and real OLE2 `.doc` and `.rtf` through `/usr/bin/textutil`, a macOS built-in it probes at every call and refuses by name where absent. `docread.ts` has neither: `sniff` still names the container, the size on disk and the suffix disagreement exactly as `_refuse` does, and the remedy clause says which server can read it — `pdf is not readable by the Node server yet (the Python server reads it); see docs/porting.md` and `<doc|rtf> is read through /usr/bin/textutil by the Python server and not by the Node server; see docs/porting.md`. No runtime dependency is allowed into `runtime-ts` (one runtime dep, `package.json`), so the pdf side is a PORT and not an install: **job44 ports `pdfread`** and closes the pdf half of this row; doc/rtf stay refused on Node until a reader that is not a macOS binary exists. Ruled in `tools/conformance/suites/docread.mjs` — `extract: <fixture>: <kind> is RULED` over eight fixtures (`tiny.pdf`, which the reference READS to one row; `doc.pdf`, `sheet.xlsx.pdf`, `named.xlsx`, header-only PDFs both refuse; `real.doc` and `sheet.xls`, OLE2 signatures both refuse; `bad.rtf`, both refuse; `note.rtf`, read by the reference exactly where textutil is) — and, until job50 I5 (2026-09-12) retired `bantamkit_read` from the MCP roster and deleted the six wire sessions built to exercise it, also in `tools/conformance/suites/wire.mjs` as `read-ruled: id 2..7` over the same shapes on the wire plus `read-ruled: the outcome sequence` for the event log — that wire-level pointer has no live case left today; `docread.mjs` above is the only pointer still gating this row. **Every ruling has two companions**: `…: the refusal bit each side is required to carry`, a literal `{python, node}` pair that says which side must refuse (the reference's bit is a function of `textutil_path()`, reported by the reference itself, never assumed), and where both refuse `…: both refuse (the refusal bit, side to side)`, the unruled comparison CLAUDE.md requires. On a host without textutil nothing is skipped: the rulings still differ and the companions still both refuse, and the suite's note prints which host it measured. Teeth demonstrated 2026-08-28: making the ruled cases match reddened all eight as `STALE RULING`. **AMENDED 2026-09-11 (J46-24). THE PROMISE IN THIS ROW WAS NOT KEPT, AND THE COST OF KEEPING IT IS NOW MEASURED.** The sentence above says "**job44 ports `pdfread`**". Job44 (`fix/job44-register-drain`) was the register-drain job; `NODE_REFUSED` in `runtime-ts/src/docread.ts` still contains `'pdf'` and the port still refuses it. The port is still owed — J46-2's AS-6 audit rules `pdfread` **product-and-must-port**, the only one of thirteen unported Python modules that is product. What J46-24 adds is the price, and it is NOT the module's 1402 lines. **Measured with stdlib `trace` over `runtime-py/src/bantamkit/pdfread.py` (1097 executable lines, 184 of them import-time defs and tables, so 913 BODY lines):** the whole two-runtime gate — `tiny.pdf` plus the three header-only PDFs, which is every PDF any suite compares — reaches **398 of 913 body lines (43.6 %)**. `runtime-py/tests/test_pdfread.py` reaches **695 (76.1 %)**. **Twenty-one functions are reached by the differential gate not at all**, and they are not the edges: `parse_cmap` (38 body lines — the `/ToUnicode` reader that IS this module's whole provenance argument), `_do_xobject` (37), `_png_predictor` (33), `_lzw` (30), `_cid_widths` (24), `_runlength` (15), `_flate`'s truncated/raw/leading-junk tolerance cascade (14 of which the gate reaches 0 and pytest 3), `glyph_to_unicode` and the AGL (12), `_parse_hex_string` (10), `_ascii85` (10), `_unvouched_rows` (8), `_tiff_predictor` (8), `_asciihex` (6), and the `PdfText`/`PdfPage` count properties. **`_lzw`'s 30 body lines are reached by NEITHER gate — not the conformance suite and not pytest.** So a port that turns this gate green ports 43.6 % of the module and ships the other 56.4 % as code no differential case can see, which this job has measured nine separate times to be the exact blind spot of a two-runtime suite. `pdfread.py`'s own docstring sets the standard the port would be breaking: "any decryption code here would be unmeasured code, which this program does not ship". **The extractor is not the hard part, and that is measured too.** Every CPython facility `pdfread` leans on has a Node equivalent, probed on this machine 2026-09-11 rather than assumed: `zlib.decompressobj().decompress` on a truncated stream ↔ `zlib.inflateSync(buf, {finishFlush: Z_SYNC_FLUSH})` (both recover `hello world hello world` from a 4-byte-short deflate; plain `inflateSync` throws `Z_BUF_ERROR`, which is why the option is load-bearing); `unicodedata.category` ∈ {Cc, Cf, Cn, Co, Cs} ↔ the single regex `/\p{C}/u` (verified true for U+0081/U+200D/U+E000/U+0378/lone surrogate and false for `A`); `cp1252`/`mac_roman` ↔ `TextDecoder('windows-1252')`/`TextDecoder('macintosh')`, which CONVERGE with CPython despite disagreeing — CPython raises `UnicodeDecodeError` on the five unmapped cp1252 bytes (0x81, 0x8D, 0x8F, 0x90, 0x9D) and skips them, WHATWG decodes them to the matching C1 control and `_vouchable` then drops them as `Cc`, so both sides omit the same five codes; `utf-16-be` ↔ `TextDecoder('utf-16be')`; `base64.a85decode` and bytes-mode `re` have no builtin, and are a hand-rolled decoder and the latin-1 1-byte-1-char string idiom respectively. **The one divergence no conformance case can pin is UCD SKEW.** `_vouchable` drops `Cn` (unassigned), and `Cn` is a function of the Unicode version each runtime ships: this machine measures CPython 3.12.13 at `unicodedata.unidata_version` **15.0.0** and Node v25.2.1 at `process.versions.unicode` **16.0**. A codepoint assigned in Unicode 16 but not 15 is dropped-and-counted by the reference and emitted by the port, and that difference moves with the installed interpreter and runtime rather than with either codebase — so it is a divergence a ruling would have to describe rather than pin. **Therefore the port is its own job, registered in `.shiftwork/backlog.md` (2026-09-11), and its cost is dominated by FIXTURES, not by arithmetic:** the ~25-line `tinyPdf` generator in `tools/conformance/suites/docread.mjs` is what the SIMPLEST possible PDF costs, and byte-exact fixtures reaching CMaps, CID fonts, LZW, both predictors, XObjects, ASCII85 and the flate tolerance cascade do not exist and cannot be borrowed. **What J46-24 DID land here is a hole in this row's own evidence.** The row says every ruling has two companions; `tiny.pdf` — the sharpest ruling in the file, the one PDF the reference READS — had the ruling and the refusal-bit literal `{python: false, node: true}`, and NOTHING pinning what the reference read. MEASURED by mutation 2026-09-11: truncating every row by one character in `pdfread._rows_from_runs` moved `tiny.pdf` to `Hello conformanc` and `node tools/conformance/run.mjs --suite docread` still answered **1169 cases, 0 failures** — the only thing that moved was a printed note, and a note is not a case. A ruling proves the two sides still DIFFER; it never proves the READING side still reads what it read. Closed by giving `tiny.pdf` the `reads`/`sentence` pair the bzip2/lzma entries already had, which the existing companion branch then emits unchanged: ``extract: tiny.pdf: the reference reads the row as measured (`Hello conformance`)`` and `extract: tiny.pdf: the port refuses in the sentence the ruling quotes`. **Suite 1169 → 1171 cases, 16 ruled-different, 0 failures. Teeth demonstrated BOTH ways 2026-09-11:** the row-truncating mutation now reddens the first case by name, and dropping `'pdf'` from `NODE_REFUSED` in the built `runtime-ts/dist/docread.js` reddens the second; both probes were reverted and the suite is green. |
| utf-7 on Node | **the two runtimes decode a MIME text part through two different codec registries, and only one of them has utf-7.** `docread.py` decodes a `text/*` part by its declared `charset` through CPython's codec registry, which has `utf-7`, so a part declaring `charset=utf-7` with `caf+AOk- done` in it reads as `café done`. `docread.ts` decodes through the WHATWG Encoding Standard's `TextDecoder`, whose label table deliberately has no utf-7 (the standard dropped it as a security hazard), so the label is unrecognised, the fallback is UTF-8, and the same bytes read as `caf+AOk- done` — one row on both sides, one token apart. Both sides READ the file; neither refuses. The port DOES now carry CPython's single-byte codec tables — `runtime-ts/src/charsets.ts`, generated by `runtime-ts/scripts/charsets-table.py` from the interpreter's own `encodings` package (79 single-byte codecs, 326 aliases, 121 modules at CPython 3.12.13 — **AMENDED 2026-09-04: 72 single-byte codecs.** Review round 4's H1 (`666f14f`) found the generator judging statelessness with a six-lead-byte probe containing neither ESC (`0x1b`) nor `~` (`0x7e`), so SEVEN stateful modules — `hz` and the six `iso2022_jp*` — had been written out with a 256-character byte table they cannot have. The generator now sweeps all 65,536 ordered pairs and refuses all seven; 326 aliases and 121 modules are unchanged) and pinned against the live registry by the `charsets` conformance suite (`src/charsets.ts is what scripts/charsets-table.py writes for the live registry`, plus all 256 bytes of every codec decoded by the reference and compared to the table) — so the earlier reasoning here, that a second registry would be a maintenance burden, no longer applies to byte tables. It still applies to utf-7: utf-7 is a stateful modified-base64 transform, not a byte table, the generator cannot write it out, and no decoder for it is written, so the label still falls to UTF-8 on the port. Ruled in `tools/conformance/suites/docread.mjs`: `extract: utf7.eml: utf7 is RULED` over the whole answer, with `…: the refusal bit each side is required to carry` pinning `{python: false, node: false}`, `…: both read (the refusal bit, side to side)` as the unruled companion, and `…: the same shape around the ruled row` comparing kind, part names, row counts and omissions unruled so the ruling cannot hide a second difference. Teeth demonstrated 2026-08-28: forcing the ruled case to match reddened it as `STALE RULING` (`node tools/conformance/run.mjs --suite docread`: 774 cases, 1 failure), then the probe was removed. |
| `hz` and `iso-2022-kr` on Node | **the same divergence as the row above, under two more names — two stateful escape codecs CPython has and the WHATWG Encoding Standard does not.** `docread.py` decodes a `text/*` part by its declared `charset` through CPython's codec registry, which has `hz` and `iso2022_kr`; `docread.ts` decodes through `TextDecoder`, whose label table has neither, so the label is unrecognised, the fallback is UTF-8, and the escape machinery comes back as literal text. MEASURED 2026-09-04 on the two fixtures built in `tools/conformance/suites/docread.mjs`: `hz.eml`'s `~{:O::~}` reads `合汉` on the reference and `~{:O::~}` here; `iso2022kr.eml`'s `ESC $ ) C SO = " SI` reads `숱` there and `\x1b$)C\x0e="\x0f` here. Both sides READ the file to one row; neither refuses. THIS IS NOT NEW BEHAVIOUR and it is not a regression: `decodeCharset`'s own docstring already said these labels fall to UTF-8. What was missing was the PRICE — review round 4 found it with no divergence row, no `ruling:` case and no companion, which is a CLAUDE.md violation whatever the behaviour is. The cause is the same as `utf-7 on Node`: each is a stateful escape transform, not a byte table, so `runtime-ts/src/charsets.ts` cannot carry it. H1 (`666f14f`) is what made this visible — the generator's statelessness probe used to be six hand-picked lead bytes containing neither ESC (`0x1b`) nor `~` (`0x7e`), so seven stateful modules were written out with a 256-character byte table they cannot have; the full 65,536-pair sweep refuses all seven (79 -> 72 tables) and the labels now reach the decoder chosen by measurement over 8,829 inputs against CPython (ICU 5,664 correct, byte table 5,021, utf-8 4,339). `hz`, `iso2022_kr` and `utf_7` score 0 % through WHATWG, which is why six labels route to ICU and not nine. Not ported, because lifting it means three modified-escape decoders written by hand under the no-dependency rule, for shapes nothing in the measured corpora (`docs/eval-data/`) uses. Ruled in `tools/conformance/suites/docread.mjs`: `extract: hz.eml: statefulCjk is RULED` and `extract: iso2022kr.eml: statefulCjk is RULED` over the whole answer, each with `…: the refusal bit each side is required to carry` pinning `{python: false, node: false}`, `…: both read (the refusal bit, side to side)` as the unruled companion — which is the case that catches one side starting to REFUSE, something a ruling can never do — and `…: the same shape around the ruled row` comparing kind, part names, row counts and omissions unruled. Teeth demonstrated 2026-09-04: before the rulings existed the same two fixtures gave `FAIL: 1050 cases, 4 failures`; with them, `PASS: 1048 cases, 15 ruled-different, 0 failures`. |
| bzip2 and lzma zip members on Node | **the reference reads a zip member stored with compression method 12 (bzip2) or 14 (lzma); the port refuses it by member, method number and name.** CPython's `zipfile` links the `bz2` and `lzma` modules and decompresses both methods transparently, so a `.docx` whose `word/document.xml` was written with `ZIP_BZIP2` or `ZIP_LZMA` reads to its row (`hello` in the fixture). `docread.ts` decompresses through `node:zlib`, which has deflate and nothing else the zip format names, and `runtime-ts` may carry no runtime dependency beyond the one in `package.json` — so the port refuses with `<name> is a zip but its <member> uses compression method 12 (bzip2), which the Node server cannot decompress (the Python server reads it); see docs/porting.md` (14 (lzma) for the other). **AMENDED 2026-09-04 (review round 4, M1): this row rules the REQUIRED member only.** An OPTIONAL member stored with the same method is now PARITY, not a ruling: `isUnreadableOptional` omitted `DocumentReadError`, so a `.xlsx` whose `xl/styles.xml` was written with `ZIP_BZIP2` made the port refuse the whole document the reference reads. Fixed in `aa49760` with the fixture `bzip2-optional-styles.xlsx` (built in `runtime-ts/test/docread-fixtures.mjs`), compared UNRULED in the `docread` suite: a member this port cannot decompress costs that MEMBER and never the document, and both sides answer the same bytes. **Residual, unfixed — MEASURED AND FIXTURED 2026-09-06 (job44 U17), and it now has a row of its own:** a bzip2 `xl/styles.xml` that carries DATE FORMATS still diverges — the reference decompresses it and emits the `number-format` omission, and this port cannot produce it. Same cause as this row, and still unfixed for the same reason; what changed is that it is no longer a prediction. The fixture the residual said did not exist is `bzip2-date-styles.xlsx`, with the control `deflate-date-styles.xlsx` beside it, and the ruling is the row below, "a bzip2 `xl/styles.xml` that carries date formats". Was roadmap row 8 (t). Method 9 (deflate64), the encrypted flag and a damaged member are NOT rows here — since round 3 (H1/H2) each has its own sentence and BOTH sides print it, pinned unruled in `docread` (the checked-in `compression-method-9.docx`, `encrypted-member.docx`, `encrypted-mimetype.odt`, `bad-crc.docx`, `corrupt-deflate.docx`) and, until job50 I5 (2026-09-12) deleted the session, in `wire`'s `read-round3` session as literals — that wire-level pointer is dead today; `docread`'s checked-in fixtures are the only pointer left: `<name> is a zip but its <member> uses compression method 9, which this reader cannot decompress` (method 9 used to print the encrypted sentence, because `zipfile` raises `NotImplementedError` for both; the reference now reads the method off the member's header first); `<name> is a zip but its <member> is encrypted, so this reader cannot read it without a password`; and `<name> is a zip but its <member> is damaged (<cause>), so this reader cannot read it`, where the parenthesised cause is CPython's own words — `Bad CRC-32 for file 'word/document.xml'` from `zipfile`, `Error -3 while decompressing data: invalid block type` from `zlib` — which the port reproduces byte for byte **for every cause zlib names** (`docread.ts` `isDamagedMember`, the `BadZipFile` and `zlib.error` sentences). **AMENDED 2026-09-04 (review round 4, L3): the unqualified "byte for byte" was wider than what is measured.** The port rebuilds the sentence by hand as `` `Error ${e.errno} while decompressing data: ${e.message}` ``, which is exact for the shape a fixture exercises (`corrupt-deflate.docx`, zlib return code -3 with `msg = "invalid block type"`). CPython's `zlib_error` formats `"Error %d %s"` with NO cause clause when `zst.msg` is `NULL`, and substitutes its own fixed strings (`incomplete or truncated stream`, `inconsistent stream state`, `invalid input data`) before that; `node:zlib`'s message in those cases is its own and the two sentences would differ. No input that makes zlib return an error with a null `msg` has been constructed, so this is a GAP, honestly unmeasured, and not a measured divergence — which is exactly why the claim is narrowed to the class a fixture holds rather than left standing over a class nobody has reached. Registered as roadmap row 8 (s). Ruled in `tools/conformance/suites/docread.mjs` (`extract: bzip2.docx: bzip2 is RULED`, `extract: lzma.docx: lzma is RULED`, each with `…: the refusal bit each side is required to carry` as the literal `{python: false, node: true}`, `…: the reference reads the row as measured` pinning `hello` — generated from the reference's own run, not typed — and `…: the port refuses in the sentence the ruling quotes` pinning the port's sentence with its method number) and, until job50 I5 (2026-09-12) deleted it, in `tools/conformance/suites/wire.mjs`'s `read-round2` session (ids 7 and 8 ruled, the same three companions on the wire, and `…: the reference's manifest names one part of one row`) — that wire-level pointer has no live case left; `docread.mjs` is the only one that still gates this row. Neither side refuses on BOTH, so there is no side-to-side refusal-bit companion; the literal pair is what says which side must read. Teeth demonstrated 2026-08-29: forcing the ruled case to match reddened it as `STALE RULING` (`node tools/conformance/run.mjs --suite docread`), then the probe was removed. Lifting it means a bzip2 and an lzma decoder written for this program under the no-dependency rule; nothing in the measured corpora (`docs/eval-data/`) uses either method, so it waits. |
| a bzip2 `xl/styles.xml` that carries date formats | **neither runtime refuses and both read the same row; only the reference can say what the number IS.** The row above rules the REQUIRED member and records, since round 4 (M1), that an OPTIONAL member stored with method 12 costs that member and not the document — `bzip2-optional-styles.xlsx` pins that as parity. What M1 left standing, and named as a residual with no fixture, is that the two runtimes do not lose the same AMOUNT when the member carries something. `bzip2-date-styles.xlsx` (built in `runtime-ts/test/docread-fixtures.mjs`) is that fixture: an `.xlsx` whose `xl/styles.xml` declares `yyyy-mm-dd` at the `cellXfs` index cell A1 uses, and whose A1 is the bare number `46235`. `docread.py` decompresses the member through `bz2`, resolves the style and emits `Omission(subject='number-format', count=1, where=('A',), what='yyyy-mm-dd')`; `docread.ts`'s `dateFormats` catches the method-12 refusal as an unreadable OPTIONAL member (`isUnreadableOptional`, which is what M1 made it do) and answers no formats, so the part's omission list is empty. Everything else matches: kind `xlsx`, one part `Sales`, one row `46235\tok`, `text_bytes` 8, no document-level omission, no refusal on either side. In an `.xlsx` the number format is the ONLY thing separating a serial date from a plain number, so the port hands back a workbook whose `46235` it cannot explain. Same cause and same remedy as the row above — `node:zlib` has deflate and nothing else the zip format names, and runtime-ts may carry no new runtime dependency, so lifting this means the same bzip2 decoder that row waits on. Was roadmap row 8 (t); MEASURED 2026-09-06 (job44 U17), which is what turned the register's prediction into a fixture. Ruled in `tools/conformance/suites/docread.mjs` as `extract: bzip2-date-styles.xlsx: bzip2Styles is RULED`, with four companions, three of them NON-ruled: `…: the refusal bit each side is required to carry` pinning the literal `{python: false, node: false}`, `…: both read (the refusal bit, side to side)`, `…: the same shape around the ruled row (kind, parts, row counts, omissions)`, and — because the divergence here is a missing OMISSION rather than a differing row, which the shape case does not reach — `…: the reference discloses what the unreachable member carries, as measured` and `…: the port discloses nothing, because the member holding it is method 12`, each pinning one side's omission list as a literal. **The ruling comes with a CONTROL, which no other row here has**, and it is the reason this row can be believed: `deflate-date-styles.xlsx` is the same workbook with the same `xl/styles.xml` CONTENT — same CRC `0x7e197e5f`, same 225 uncompressed bytes, one header field apart — behind method 8, and `the bzip2-styles ruling has a control: the same styles behind method 8 make BOTH sides disclose` pins that both runtimes emit the omission on it. Without that case a reader that stopped resolving date styles ENTIRELY would leave both sides silent, the ruled comparison would start matching and be reported as a stale ruling, and the two disclosure companions would both read `[]` — a green suite over an input that had lost its teeth, which is the exact shape three parity bugs already survived in this repo. **Teeth demonstrated 2026-09-06**, by making that very regression: the styled cell's `s="1"` was changed to `s="0"` in `runtime-ts/test/docread-fixtures.mjs` — the M1 blind spot, deliberately re-created — and `node tools/conformance/run.mjs --suite docread` reddened three cases by name, `extract: bzip2-date-styles.xlsx: bzip2Styles is RULED — STALE RULING: the case no longer differs`, `…: the reference discloses what the unreachable member carries, as measured`, and the control, then the probe was reverted and the suite is green (1,078 cases, 16 ruled-different, 0 failures at the time of the run; the case count moves with the repo). The unit layer has the same teeth: treating `bzip2-date-styles.xlsx` as parity in `runtime-ts/test/docread.test.mjs`'s `DIVERGENT` map fails 2 of its 50 tests on the missing omission. |
| RFC 2231 charset continuations on Node | **RETIRED by J98-2: owner ruling G8 DC6 of 2026-12-10 ("Python") moved the port to `email.policy.default`'s parameter parsing, so both read `café au lait`; the text below is the history.** **the two runtimes reassemble a `Content-Type` parameter differently, and only one of them reassembles it at all.** RFC 2231 lets a parameter arrive in numbered pieces (`charset*0=utf-8; charset*1=…`) or as an encoded value (`charset*=utf-8''…`). `docread.py` reads a MIME part's charset through `email.policy.default`'s header parser, which joins the pieces with semantics that are its own: `charset*1=x; charset*0=y` joins to `yx`, and a plain duplicate `charset=utf-8` on the same header LOSES to the continuation. So `rfc2231-charset.eml` (checked in under `runtime-py/tests/data/docread/`) decodes as UTF-8 and reads `café au lait`. `docread.ts` reads the plain `charset=` parameter only, finds no usable label, and decodes the same bytes through UTF-8 with replacement: `caf� au lait`. Both sides READ the file to one row of one part; the row differs by two bytes' worth of replacement characters (the reference's row is 12 UTF-8 bytes, the port's 14), and the `text_bytes` figure moves with it. Not ported, because porting it means carrying `email`'s parameter reassembly — its piece ordering, its duplicate rule, its language tag and its percent-decoding — for one row on one shape, far over the port budget. Ruled in `tools/conformance/suites/docread.mjs`: `extract: rfc2231-charset.eml: rfc2231 is RULED` over the whole answer, with `…: the refusal bit each side is required to carry` pinning `{python: false, node: false}`, `…: both read (the refusal bit, side to side)` as the unruled companion, and `…: the same shape around the ruled row` comparing kind, part names, row counts and omissions unruled. On the wire, until job50 I5 (2026-09-12) deleted the session, `read-round2: id 10` in `tools/conformance/suites/wire.mjs` was the ruling, with the same two companions and `…: the same manifest around the ruled row`, which blanked the row and its byte count and compared the rest of the manifest byte for byte — that wire-level pointer has no live case left today; `docread.mjs` above is the only one still gating this row. Teeth demonstrated 2026-08-29: forcing the ruled case to match reddened it as `STALE RULING`, then the probe was removed. |
| `<!ATTLIST>` defaults on Node | **the reference's `expat` applies an internal DTD's `<!ATTLIST>` default attribute values; the port's internal-subset walk skips the declaration.** `attlist.xlsx` (built in `tools/conformance/suites/docread.mjs`) is a sheet whose XML opens `<!DOCTYPE worksheet [<!ATTLIST c t CDATA "s">]>` and holds a `<c r="A1"><v>0</v></c>` written WITHOUT a `t` attribute. `docread.py` reads it through `xml.etree`'s expat, which supplies the default `t="s"`, so the cell is a shared-string index and reads `SHARED`; `docread.ts`'s `parseDoctype` reads `<!ENTITY>` declarations (pinned unruled by `internal-dtd-entity.docx`) and skips `<!ATTLIST>` over its quoted strings, so the cell is a number and reads `0`. Both sides READ the file to one row of one part; the row differs by that one cell (`SHARED\tplain` against `0\tplain`, measured 2026-08-29 on both). Not ported, because applying defaults means carrying expat's attribute-declaration model (per-element, per-attribute, `#IMPLIED`/`#REQUIRED`/`#FIXED`, the CDATA/NMTOKEN normalisation) into a walk that exists to read four element names, and no OOXML writer emits an internal DTD at all — this was a "gap the differential cannot see" until H3 built the fixture that shows it. Ruled in `tools/conformance/suites/docread.mjs`: `extract: attlist.xlsx: attlist is RULED` over the whole answer, with `…: the refusal bit each side is required to carry` pinning `{python: false, node: false}`, `…: both read (the refusal bit, side to side)` as the unruled companion, and `…: the same shape around the ruled row` comparing kind, part names, row counts and omissions unruled. Teeth demonstrated 2026-08-29: removing the `<!DOCTYPE>` from the fixture made the two rows match and reddened the case as `STALE RULING` (`node tools/conformance/run.mjs --suite docread`: 983 cases, 1 failure), then the fixture was restored. |
| `str.isalpha()` against `\p{L}` in `skillaudit` | **the two runtimes read two different Unicode databases, and they are compiled against two different revisions of the standard.** `skillaudit.py` asks CPython's own tables through `str.isalpha()` and `str.isalnum()`; `skillaudit.ts` asks V8/ICU through `/\p{L}/u` and `/[\p{L}\p{N}]/u`. **Since #316 G6 (J94-5, J94-5P) the Python is generated from `skillaudit.ts`, and the difference stands, one layer down:** the two tests are `pysem.ts`'s `pyEndsWithAlpha` / `pyStartsWithAlpha` (the apostrophe guard, `betweenApostrophes`) and `pyHasAlnum` (the punctuation filter, `hasContent` / `_has_content`), whose adapter rows answer `s[-1:].isalpha()`, `s[:1].isalpha()` and `any(c.isalnum() for c in s)` in Python (CPython's tables) while Node runs the `\p{L}` patterns (ICU's); the hand-written `_is_letter` / `isLetter` named below are gone. Recounted by J94-D over every code point but the surrogates: Node v26.13.0 (`process.versions.unicode` 17.0) answers 145,672 letters and 147,596 letters-or-numbers, CPython 3.12.13 (15.0.0) 136,104 `isalpha` and 137,935 `isalnum`, 9,568 and 9,661 more on Node, each one unassigned in CPython's tables (J94-5's sweep); U+1C89 is still a letter on Node and not in CPython, so the two ruled cases below still differ. MEASURED 2026-09-05 by brute force over all 1,112,064 code points (`0x0000`-`0x10FFFF` less the surrogate range) on this machine: CPython 3.12.13 carries `unicodedata.unidata_version` 15.0.0 and Node 25.2.1 carries `process.versions.unicode` 16.0 (ICU 77.1); **4,924 code points disagree for alpha and 5,004 for alnum, and every disagreement is ONE-DIRECTIONAL** — the port answers letter where the reference does not, never the reverse, because 16.0 only added characters to the letter categories. The first is U+1C89 (CYRILLIC CAPITAL LETTER TJE), which is `Cn`, unassigned, in 15.0.0. It reaches TWO sites and it moves them in OPPOSITE directions. In `_is_letter` / `isLetter` (since G6 `pyEndsWithAlpha` / `pyStartsWithAlpha`) it is the apostrophe guard, so `\u1C89'race condition'\u1C89` is `['race condition']` on the reference (the flank is not a letter, so the quote delimits) and `[]` on the port — **the reference emits a `shared-trigger-phrase` the port does not**. In `_has_content` / `hasContent` it is the punctuation filter, so `"\u1C89"` is `[]` on the reference (no alnum in the phrase) and `['\u1C89']` here — the PORT keeps a phrase the reference drops. NEITHER SIDE IS WRONG: each is telling the truth about the Unicode revision it was built against, and the same reference on a CPython built against 16.0 would answer what the port answers today. Not lifted, because the fix is one of two things this program will not do: vendor a 136,104-entry category table into `runtime-ts` and re-vendor it on every CPython upgrade (the shape `runtime-ts/src/charsets.ts` takes for single-byte codecs, which is 79 tables of 256 entries, three orders of magnitude smaller and PINNED against the live registry by a suite — nothing pins a Unicode category table against a CPython that has not shipped yet), or make the reference stop asking CPython, which would make it disagree with the host it is auditing. No `SKILL.md` in either measured corpus contains a code point from the disagreeing set. Ruled in `tools/conformance/suites/skillaudit.mjs`: `phrases: the apostrophe guard over U+1C89: the Unicode version is RULED` and `phrases: the punctuation filter over U+1C89: the Unicode version is RULED`, each with `…: the answer each side is required to carry` as a LITERAL companion pinning `{python: ['race condition'], node: []}` and `{python: [], node: ['\u1C89']}` — the case that fails on its own line if CPython upgrades or ICU downgrades, rather than behind "they still differ". **There is no refusal-bit companion, and this is the judgement CLAUDE.md asks for: the difference is not refusal-shaped.** Neither runtime refuses this input; both return a list of phrases, and they differ in the CONTENT of that list. A refusal bit compared side to side would be `{python: false, node: false}` on every input this module has ever been given, ruled or not, which is a case that can never go red and is exactly the vacuous gate the rule exists to prevent. What the rule is protecting against — a ruling staying green while the port quietly stops answering at all — is instead covered by FOUR non-ruled ascii twins, two per ruled site: the same constructions with `A` in place of U+1C89, in both polarities. One of each pair is where the shared rule SUPPRESSES the phrase (both sides answer `[]`, which says the rule is still there) and one is where it KEEPS it (both answer a non-empty list, which is the case a reader that finds nothing fails). Each also carries a both-sides literal, so a twin cannot pass because both runtimes broke the same way. The second of each pair is not decoration: MEASURED 2026-09-05 by making `phrases` return `[]` for every input, the punctuation-filter ruling self-detects — it goes `STALE RULING`, because both sides then answer `[]` — and the apostrophe-guard ruling does NOT, because the reference's answer there is the non-empty one; the guard's `guard does not fire` twin is the only case in the suite that catches it, and the first draft of this row had only the vacuous half of the pair. Teeth demonstrated the same day: replacing U+1C89 with `A` in the two ruled texts reddened both as `STALE RULING` (4 differed), and killing `phrases` reddened 36 cases including two twins while one ruling stayed green; both probes were removed. |
| `--install`'s recorded command | **each runtime registers ITSELF by absolute path, and that is the point.** `--install <host>` writes an MCP entry into a host's configuration. Since J51-4 BOTH runtimes record an absolute command: `runtime-ts` records `<absolute node> <absolute dist/cli.js>` — `process.execPath` and the `cli.js` of the install a host should launch — and `runtime-py` records its own console script by absolute path (falling back to `<absolute python> -m bantamkit.mcpserver` when invoked that way). What still differs is the interpreter and the entry point, and it always will: making them agree would mean one distribution sending a host to look for the other's runtime — a pure-npm install has no Python, and a `pip install` has no npm. **Why the port stopped recording `npx -y bantamkit-mcp`, which this row used to say it did: a measurement.** The job51 prep probe (2026-09-14/15, macOS, node v25.2.1, npm 11.6.2, the published `bantamkit-mcp@0.33.0`, the network cut by pointing `npm_config_proxy`/`npm_config_https_proxy` at a closed port so the cache key is unchanged, host PATH `/usr/bin:/bin:/usr/sbin:/sbin`): with a WARM cache, `npx -y bantamkit-mcp@0.33.0`, `npx -y bantamkit-mcp` and `npx -y bantamkit-mcp@latest` each hung silently past 45 s with 0 bytes on stdout — a host reports that as a handshake timeout. The same package kept by `npm i --prefix <dir>` and launched as `<abs node> <dir>/node_modules/bantamkit-mcp/dist/cli.js` answered `tools/list` with 12 tools in 0.11 s; that prefix's own `.bin/bantamkit-mcp` shim exited 127 (`env: node: No such file or directory`), which is why the recorded command names node itself and not a shim or a bare `node`. The user ruled (2026-09-15) that `--install` makes a one-time kept install and records an absolute command. Everything else about the report and the written file is IDENTICAL: the file, the key (`servers` for VS Code, `mcpServers` for the other three), the entry shape, the backup name, the refusal sentences, and the exit codes. Ruled in `tools/conformance/suites/cli.mjs` as `install-<host>/stdout-command-line`, over three hosts, and **each ruling has a companion**, `…/stdout-everything-else`, comparing every byte of the report the ruling does not cover — so a runtime that changed the file it writes, the key it writes under, or the backup it takes fails while the ruling still "differs". **And since J51-6 a literal**, `install-cursor/PINNED PER SIDE: each runtime records itself by absolute path, against this file`, pins what each line IS (`<PYTHON> -m bantamkit.mcpserver` against `<NODE> <checkout>/runtime-ts/dist/cli.js`), because a port that went back to `npx` would still differ from the reference and leave every ruling green. The idempotent arm (`install-cursor-again`) is deliberately NOT ruled: a second run prints no `command:` line at all, so its whole report is compared as bytes. Attaching a ruling there was tried and the harness reported `STALE RULING: the case no longer differs`, which was right. **AMENDED 2026-09-20 (job62, J62-4/J62-5/J62-8; row written by J62-9): this row now covers `--install-hooks` as well, EXTENDED rather than duplicated, because it is the same genuinely-different-object one surface further out.** `--install-hooks` writes a command a HOST will launch — seven `~/.claude/settings.json` hook entries, ONE command for all seven, because the event arrives on stdin and never in argv — so each runtime again records ITSELF by absolute path. Measured 2026-09-20 in a throwaway `HOME` (both `HOME` and `USERPROFILE` redirected, and the redirect asserted from inside each runtime before a byte was written), `--install-hooks --yes`: the reference records `/Users/…/mise/installs/python/3.12.13/bin/python3.12 -m bantamkit.mcpserver --hook` and the port `/Users/…/mise/installs/node/25.2.1/bin/node /Users/…/runtime-ts/dist/cli.js --hook`. A pure-npm install has no Python in it and CPython installs no `cli.js`, which is the same reason as above. It is a SPELLING and not a refusal — both sides write, both write the same seven events in the same order, with the same matchers and the same `timeout: 10` — so it owes no refusal-bit companion; what it gets instead is the WHOLE written document compared unruled, which measured differs in exactly the seven `command` strings and nothing else. Ruled in `tools/conformance/suites/hooks.mjs` as `install-hooks: the recorded command — each runtime registers ITSELF, by absolute path`; beside it unruled, `install-hooks: PINNED PER SIDE: each runtime names its own interpreter and entry point` pins `{python: "<PYTHON> -m bantamkit.mcpserver --hook", node: "<NODE> <CLI> --hook"}`, because a port that went back to `npx -y bantamkit-mcp` would still DIFFER from the reference and leave the ruling green; `install-hooks: the written settings.json, byte for byte, with the ruled command masked` compares every other byte of the document; and `install-hooks-no-tty` pins the one state in which neither side writes at all — the same three-line refusal, on stderr, exit 2, nothing written, per side as well as side to side. |
| `--install` from an `npx` cache: the kept install (J51-4) | **the port records a KEPT install it makes itself, and the reference has no such branch because it never derives `ephemeral`.** When the port's `currentInstall()` says `ephemeral` — it is running out of an `npx` cache, a directory npm may discard and whose launch command hangs offline (row above) — `--install` does not record the cache. It records `<absolute node> <homedir>/.bantamkit/mcp/node_modules/bantamkit-mcp/dist/cli.js`, and if that kept install does not already report this version or a newer one it first runs `npm install --prefix <homedir>/.bantamkit/mcp bantamkit-mcp@<this version>` once; an npm failure, or no `cli.js` afterwards, is a refusal raised before any host file is read, so no backup is taken. A second `--install` for another host finds the kept install current and runs nothing, offline. **Since J51-9a a NEWER kept install is left as it is too** (review F1): the operator ran `--update`, then `--install` from a stale `npx` cache, and installing the cache's older version over the kept install would move every host that launches it backwards. The versions are ordered by `compareVersions` in `runtime-ts/src/selfupdate.ts` — the `--update` comparator, numeric per dotted component, so `0.10.0` is newer than `0.9.0` — and a component that is not all digits sorts after every number, so a kept version that cannot be read as numbers counts as newer and is never overwritten; a blank version is no version, and npm runs as it does when the manifest is missing. The reference cannot reach this: `pipx run` and `uvx` leave no record of an ephemeral environment, so `runtime-py` never answers `ephemeral` (the AS-7a row below) and records its console script as it does anywhere — making the reference guess an ephemeral environment from cache directory names so it could mirror this branch would be the guess AS-7a refuses. Ruled in `tools/conformance/suites/cli.mjs` as `install-cursor-from-an-npx-cache-with-a-kept-install/stdout-command-line` (and, with the kept install seeded NEWER than this build — a version the harness searches for so that it sorts OLDER as a string — `install-cursor-from-an-npx-cache-with-a-newer-kept-install/stdout-command-line`, carrying the same unruled companions plus `…/PINNED PER SIDE: the kept install is newer by number, older as a string, and still at that version`), driven as a REAL PROCESS: the suite lays a copy of this build out as an `npx` cache (`_npx` marker, npm's hidden lockfile with an https `resolved`) and seeds BOTH sides' HOME with a kept install at this version, so npm never runs (the port side also runs with `npm_config_offline=true`). Beside it, unruled: `…/stdout-everything-else` (every other byte of the report), `…/stderr` and `…/exit`; `…/PINNED PER SIDE: the port records the KEPT install, the reference itself, against this file`; and `…/PINNED PER SIDE: the kept install was used as it was — npm never ran — and the host file was written`, which reads back a marker a reinstall would overwrite. **AMENDED J54-3 (2026-09-18): the branch that RUNS npm IS driven by the gate now, and it carries one more port-only behaviour — the kept install's `~/.bantamkit` gets the self-ignoring `.gitignore` every other `.bantamkit` bantamkit creates gets.** npm makes a missing `--prefix` itself, so that `npm install --prefix <homedir>/.bantamkit/mcp` is what brings `<homedir>/.bantamkit` into existence: measured on the machine this was found on, 28 MB of install tree plus the whole memory store, untracked, in a `$HOME` that is a git repository. So the port calls `ensureBantamkitGitignore` on it with `created` answered BEFORE npm runs and AFTER the two `InstallError` refusals, under the same user ruling #2 as the other creators — a `~/.bantamkit` that was already there (an older kept install, a memory store, an ignore file the operator deleted on purpose) is left exactly as it is. The reference has no counterpart because it has no kept install: it never derives `ephemeral` (the AS-7a row) and never creates a `~/.bantamkit` at all, which is the asymmetry and not a gap. Driven as a REAL PROCESS by `install-cursor-from-an-npx-cache-with-no-kept-install` in `tools/conformance/suites/cli.mjs`, from the same npx-cache copy with NEITHER side's HOME seeded and `npm` STUBBED on the port's PATH (a shell script that makes the tree npm would make and asks no network; it probes itself and the arm is omitted with a note where a bare `npm` cannot resolve to it, e.g. Windows). Ruled there by the same command-line ruling as the row above, and — **because a ruling only proves the two sides still DIFFER** — beside it unruled: `…/precondition: the stubbed npm ran and left the kept install it makes`, and `…/PINNED PER SIDE: a ~/.bantamkit the installer made is ignored, and the reference makes none`, which pins `{python: {bantamkitDir: false, gitignore: <ABSENT>}, node: {bantamkitDir: true, gitignore: <the literal>}}` — red if the port stops writing the file, and red if the reference starts scattering a `.bantamkit` into HOME. The in-process seam version of the same question stays in `runtime-ts/test/hostinstall.test.mjs` through its injectable installer. |
| `--install` on an install shape it cannot derive (J51-4) | **Since #316 J103-AY (on J103-AR (3c), (3e)): FORCED inside an `npx` cache only; outside one the port writes the entry as the reference does.** The port's command is its own `cli.js` for every shape but `ephemeral`, so it needs no origin, only "npx cache or not", which `_npx` answers without one (`Undetermined.inNpxCache`); outside a cache it records `<absolute node> <its dist/cli.js>` and exits 0, as the reference records `<python> -m bantamkit.mcpserver` from a git install (`install-cursor-from-a-git-install-outside-an-npx-cache` in `tools/conformance/suites/cli.mjs`, compared like every `--install` arm, plus `…/PINNED PER SIDE: both write the entry, each naming its own process`). Inside a cache it still refuses, as below. The reference half of (3c), measured by J103-AY: `pipx run` cannot run offline (pipx 1.18.11 upgrades its shared pip first) and `uv` has no version here, so a venv laid out as `pipx run`'s cache (`$PIPX_HOME/.cache/<hash>`) with a git `direct_url.json` stood in: `current_install()` raises `_Undetermined` with the shared sentence, and `--install cursor` exits 0 recording `<venv>/bin/python -m bantamkit.mcpserver`, a path in a cache pipx may discard. **Before J103-AY: FORCED for the gated case, decided by #316 J103-A5 (J102-A F21): only npm records an ephemeral environment.** The case runs the port from an `npx` cache (`_npx` record) whose origin is a `git+https` URL: the kept install it would record is `npm install --prefix` of this version from the registry, not the git build that runs, so it refuses rather than guess; `pipx run` / `uvx` leave no record (the AS-7a `ephemeral` row), so the reference can never know it is in such an environment and records its own interpreter. **NOT decided, reported by J103-A5:** the port refuses the same way OUTSIDE an `npx` cache (any undeterminable origin, e.g. `git+https` in an ordinary tree; measured: `ownCommand` with a shape that raises `Undetermined` answers the refusal), where its environment IS known and the reference writes; that sibling is not forced, and which way it moves (the port records its own `cli.js`, or both refuse) is for the owner. **Before J103-A5:** **the port REFUSES and the reference writes — a refusal on one side, with the refusal bit pinned per side.** Which copy a host should launch depends on the port's install shape (an `npx` cache means the kept install), so where `currentInstall()` throws `Undetermined` — a `git+https` origin in the lockfile, which is neither a package index nor a path — the port prints `error: --install could not tell how this install was made, so it will not guess which copy a host should launch: <reason>`, exits 1, and has not read the host file. The reference's `--install` never consults its shape: its console script is where it is running whatever its origin, so there is nothing to guess and it writes the entry. Forcing the port to fall back to its own `cli.js` would record a path inside an install it cannot identify — possibly a cache — which is the guess; forcing the reference to refuse would take a working registration away from a `pip install git+https://…` user for a question the reference does not have. Ruled in `tools/conformance/suites/cli.mjs` as `install-cursor-from-an-install-of-undeterminable-shape/stderr`, driven as a real process from the same npx-cache copy with a `git+https` `resolved`. **Because a ruling only proves the two still DIFFER**, `…/PINNED PER SIDE: the refusal bit, and whether the host file was written` pins `{python: {refused: false, wroteConfig: true}, node: {refused: true, wroteConfig: false}}` unruled, and `…/PINNED PER SIDE: what each process printed, against this file` pins the port's sentence prefix, its one line naming the origin, empty stdout and exit 1, and the reference's exit 0 and recorded command. A side-to-side refusal-bit case is not possible here: the bits differ by the ruling, so it would be red forever. |
| `--install`'s JSON parse error | **RETIRED (job65 / J65-18, #118) — the sentence is byte-identical now.** The row used to read: both refuse; the reason after the colon is each parser's own — CPython's `Expecting value (line 1, column 1)` against V8's `Unexpected token …` — because `JSON.parse` exposes no line and column. That premise ended when `--install` on the port stopped reading the host file through `JSON.parse` at all: it parses with `pyjson.parseJson`, the CPython-decoder port the `validate` suite pins message by message, which it needed for #118 (big integers, `1.0`, key order and `1e400` survive the parse as the reference sees them). The refusal reads `<path> is not valid JSON, so this refuses to touch it: <msg> (line L, column C)` on both sides, `install-broken-json/stderr` in `tools/conformance/suites/cli.mjs` is compared as BYTES, and the refusal bit is pinned per side against a literal in `tools/conformance/suites/install.mjs` (`install-broken-json: CPython's message, line and column, from both, against a literal`). The file is still never overwritten. |
| the ten CJK codecs on Node | **the reference decodes them through CPython's own multi-byte tables and the port through ICU's, and (as measured 2026-09-06) four of the ten labels are not even the same codec on the WHATWG side** (AMENDED 2026-11-06, #270: now five — `gb2312`, `gbk`, `big5`, `euc-kr`, `shift_jis` — and on Node 20 malformed gbk/gb2312 input now decodes as it already did on Node ≥ 22; see the note at the end of this row). `charsets.ts` carries CPython's SINGLE-byte tables and is pinned against the live registry (the row's whole point, above); `euc_jp`, `euc_kr`, `cp932`, `gb18030`, `gbk`, `shift_jis`, `big5`, `big5hkscs`, `cp949` and `gb2312` are not in that file at all — `docread.ts`'s `MULTI_BYTE_LABELS` sends each to a `TextDecoder`, with CPython's replacement policy layered on top by `decodeMultiByte`. The WHATWG label's table is not the codec's in every cell: `gb2312` is decoded by ICU's **gbk** (SUPERSEDED, #270: gbk and gb2312 are now both decoded as the `gb18030` label), `big5` carries **HKSCS**, `euc-kr` is **cp949**, `shift_jis` is **cp932**. MEASURED 2026-09-06 over 300 seeded byte strings of 2–8 random bytes (the recipe is `tools/conformance/ref/cjk_ref.py`, re-seeded per codec so all ten answer about the SAME inputs), CPython 3.12.13 against Node v25.2.1 / ICU 77.1 — how many of the 300 the two sides answer alike: `euc_kr` 298, `gb18030` 293, `euc_jp` 295, `cp932` 285, `gbk` 277, `shift_jis` 247, `big5hkscs` 211, `big5` 210, `cp949` 205, `gb2312` 141. The port collapses three of the pairs outright: `big5`/`big5hkscs` produce **byte-identical** answers here (one ICU decoder) where the reference's two differ, and so do `euc_kr`/`cp949` and `gbk`/`gb2312` (SUPERSEDED, #270: `gbk`, `gb2312` and `gb18030` now all collapse onto one decoder) — pinned as data, the two `port` digests equal and the two `reference` digests not. **THE COUNTS ARE NOT THE ONES `docs/roadmap-toolbox.md` ROW 8 (o) QUOTES, AND THAT ROW'S NUMBERS DO NOT REPRODUCE.** (o) says "300 random byte strings per codec … (seed 7)" and gives euc_jp 297 / euc_kr 296 / cp932 295 / gb18030 292 / gbk 278 / shift_jis 268 / big5 208 / big5hkscs 205 / cp949 192 / gb2312 141, and the script that produced them was never checked in. Ninety-odd reconstructions of that sentence were run on 2026-09-06 — `randbytes` and `randrange` byte streams, fixed lengths 1 through 32, `randrange`/`randint` length ranges, a corpus shared across codecs and one re-seeded per codec — and not one reproduces the ten together; the row's own profile rules a single corpus out, because it pairs `euc_jp` 297 (a rate only very short inputs reach) with `gb2312` 141 (a rate only longer ones fall to). The recipe now lives in code so the next reader is not in that position. Not lifted, because lifting it means writing CPython's CJK tables into TypeScript the way `charsets.ts` does for single-byte codecs — 79 tables of 256 entries there against tens of thousands of multi-byte mappings here — for a difference that lands on MALFORMED input: every one of the 300 is random bytes, and where the bytes are valid text in the codec both sides agree. Ruled in `tools/conformance/suites/charsets.mjs` as `ruling: cjk <codec>: ICU's table against CPython's over 300 seeded byte strings`, ten of them, **and every one carries FOUR non-ruled companions that are LITERALS in the suite** — `…: how many of the 300 the two sides answer alike` (the count, so `gb2312` moving from 141 to 150 is a failure and not a re-measurement), `…: the reference's own 300 answers, anchored`, `…: the port's own 300 answers, anchored` (two digests, which are what catch a SYMMETRIC regression a ruling structurally cannot see), and `…: the first input the two sides answer differently, both answers spelled out`. A `cjk: the seeded corpus is the same 300 inputs …` case pins the corpus digest, so a CPython whose RNG stream moved is a named failure rather than a silent re-measurement of a different corpus. **Teeth demonstrated 2026-09-06, all four in the run and then removed:** (1) forcing `gb2312`'s port answers to equal the reference's reddened it as `STALE RULING` plus 3 companions (148 cases, 4 failures); (2) editing the pinned `gb2312` count to 150 reddened exactly one case; (3) **the symmetric-regression probe, which is why the digests exist** — appending the same string to BOTH sides' answers for all ten codecs left all 12 rulings GREEN and all ten `matched` counts GREEN, and reddened 30 cases, every one of them an anchor (148 cases, 30 failures). A ruling-only pin would have passed that run. **AMENDED 2026-11-06 (#270):** `runtime-ts/src/docread.ts` `MULTI_BYTE_LABELS` now maps `gbk`, `gb2312` and `gb18030` all to the `gb18030` TextDecoder label, because WHATWG makes `gbk`/`gb2312` labels of the gb18030 decoder and Node 20's own `gbk`/`gb2312` decoders disagreed with Node >= 22. The `gbk` and `gb2312` port digests now equal `gb18030`'s (`3782257c09f83754`, was `7d0fc728ce734f23`); the matched counts above are unchanged (`gbk` 277, `gb2312` 141, `gb18030` 293); five of the ten labels are still not the same codec on the WHATWG side: `gb2312` and `gbk` are decoded as gb18030 (a superset, still not CPython's gb2312/gbk codec), `big5` carries HKSCS, `euc-kr` is cp949, `shift_jis` is cp932. |
| ISO-2022-JP's eight characters on Node | **the same cause under a stateful codec, and unlike the row above this one bites on VALID text.** `docread.ts`'s `ESCAPE_LABELS` sends the six `iso2022_jp*` modules to ICU's `iso-2022-jp` decoder whole (a plain `TextDecoder`, never `decodeMultiByte`, because that walk assumes a byte under 0x80 is its own ASCII character, which is exactly what an escape sequence is not). ICU maps six JIS X 0208 code points the way Windows-31J does where CPython maps them the way JIS X 0208 does, and rejects two controls CPython passes through. MEASURED 2026-09-06 as a **census, not a sample**: every one of the 7,008 characters CPython's `iso2022_jp` round-trips, encoded by the reference and decoded one at a time by both sides. Eight differ, and they are `U+00A2 -> U+FFE0` (CENT SIGN -> FULLWIDTH CENT SIGN), `U+00A3 -> U+FFE1` (POUND SIGN), `U+00AC -> U+FFE2` (NOT SIGN), `U+2016 -> U+2225` (DOUBLE VERTICAL LINE -> PARALLEL TO), `U+2212 -> U+FF0D` (MINUS SIGN -> FULLWIDTH HYPHEN-MINUS), `U+301C -> U+FF5E` (WAVE DASH -> FULLWIDTH TILDE), and `U+000E`/`U+000F` (SHIFT OUT / SHIFT IN) which CPython passes through and ICU answers `U+FFFD` for — a refusal rather than a remapping. **THIS REFUTES THE "EVERY ONE" HALF OF `docs/roadmap-toolbox.md` ROW 8 (o)'s AMENDMENT**, which says the residual is "12 of 900 valid-text inputs, and every one of the 12 is the WAVE DASH". The wave dash is ONE of eight, and it is simply the most-cited member of a well-known family; the register generalised from a sample that happened to contain only it. The sample shape was re-run too (900 seeded strings of 1–8 of those characters, same seed): **7 of 900 differ here, not 12, over five of the eight characters** — the same point from the other side, that a sample cannot settle a claim about WHICH characters. Not lifted, for the reason the row above gives. Ruled in `tools/conformance/suites/charsets.mjs` as `ruling: cjk iso2022_jp: ICU's JIS X 0208 mapping against CPython's, over every character CPython round-trips` and `ruling: cjk iso2022_jp: the same difference in the shape roadmap row 8 (o) sampled`, **with the companion that matters pinning the CHARACTERS and not the count** — `cjk iso2022_jp: WHICH characters the port answers differently, by code point — the case a count cannot be` is the literal map above, beside `…: how many characters the reference round-trips at all` (7,008) and four anchored digests, two per side per corpus. **Teeth demonstrated 2026-09-06:** swapping the pinned `U+301C -> U+FF5E` key for a different character while leaving the NUMBER of differing characters at eight reddened that one case — which is the property the brief asked for, that a count staying 12 while the differing characters change is a gate that missed something. |
| `install_shape: ephemeral` (AS-7a) | **the port answers the word and the reference never does, because only one ecosystem writes the fact down.** npm puts an `_npx` marker into an `npx` cache project's own `package.json`, so an ephemeral environment is a RECORD the port reads; `pipx run` and `uvx` leave no equivalent, and telling one of their environments from an ordinary venv would mean pattern-matching cache directory names — a guess, and this surface does not guess. The word is declared in BOTH vocabularies (`INSTALL_SHAPES`) so a consumer of either runtime handles one set of five rather than two it has to reconcile. **What this row does NOT license:** the shape is the ENVIRONMENT and `install_source` is the ORIGIN, two axes, and the measured incident is both at once — an `npx` cache filled from a tarball that is gone. So the origin survives the environment word: `install_source`, `install_source_exists` and the whole `install-source-missing` sentence are compared UNRULED over the same fixture. Driven both sides 2026-09-11 over one matched install: reference `local-file`, port `ephemeral`, identical origin path, identical condition. `install: an npx cache filled from a tarball is `ephemeral` on the port and `local-file` on the reference` in `tools/conformance/suites/install.mjs`, with `install: the npx cache keeps the origin the environment word did not replace` beside it. |
| an `http(s)` install origin (AS-7a) | **Since #316 J103-AY (J103-AR (3a)): the same refusal on both, except under `npm install -g`.** npm keeps the spec it was handed in the installing project's own `package.json` (`"bantamkit-mcp": "^1.0.0"` against `"bantamkit-mcp": "http://…/bantamkit-mcp-1.0.0.tgz"`, measured by J103-AR, npm 11.6.2), so an https `resolved` whose spec is an http(s) URL is refused in the reference's sentence, and a range, or no spec, is `registry`; compared unruled (`http-origin`, `registry-range`). **FORCED only for `npm install -g`**, which writes no root manifest, so the spec is recorded nowhere and the port answers `registry`: ruled by `install: an http(s) origin under npm install -g is refused by the reference and is `registry` on the port` (`http-origin-global`), its refusal bit pinned per side. **Before J103-AY: FORCED, decided by #316 J103-A5 (J102-A F21 D2): what each installer writes down.** pip writes a PEP 610 `direct_url.json` only for an install that did not come from an index, so an https URL there is positive evidence of an explicit archive URL; npm writes the same https `resolved` into its hidden lockfile for every registry install and for an explicit tarball URL alike, so the port cannot refuse the one without refusing every registry install, and the evidence cannot exist in an npm tree. Both still answer as below; the `ruling:` text names this mechanism. **Before J103-A5:** **the reference REFUSES it and the port calls it `registry` — a difference in the refusal, not in a sentence.** PEP 610 records an http archive as a direct URL that is not a path, and the reference will not round it to one of five words. On the port the npm registry IS an https URL, and telling a published tarball URL from the configured index would mean knowing which index was configured. Either way the origin is REMOTE, so it can never be the dangling-local-path defect AS-7 exists for, and the route out is a reinstall from a name or from that same URL. Ruled by `install: an http(s) origin is refused by the reference and is `registry` on the port`; **and because a ruling only proves the two still DIFFER, never that either still refuses,** the refusal BIT is pinned per side, unruled, by `install: the three refusal bits against a literal`. The underivable origin the two sides still SHARE is `git+…`, compared unruled over its own fixture. |
| a running file no `package.json` owns (AS-7a) | **Since #316 J103-AY (J103-AR (3b)): `checkout` on both; no ruling.** Node 26 loads and runs a build with no `package.json` above it (measured by J103-AR), and no installer put it there, so it is what the reference calls a tree no installer RECORD lists: `checkout`, source `null`, the checkout reason. Compared unruled (`unowned-file`). The CLI's `version()`, which read that `package.json` and died with an uncaught ENOENT (J103-AR m2), now refuses in one sentence, exit 1, where a version is needed (the server, `--update`); `--install` needs one only for an `npx` cache's kept install and no longer asks. **Before J103-AY: FORCED, decided by #316 J103-A5 (J102-A F21 D3): what each module system calls a package.** CPython names a package by its import path and needs no file beside the code, so a module no installer RECORD lists is a source tree on `sys.path`; Node names a package by the nearest `package.json` (its package scope), npm never installs without one and a checkout has `runtime-ts/package.json`, so a file with none above it is neither. The reference cannot refuse the same way without refusing every source tree on `sys.path`. Both still answer as below; the `ruling:` text names this mechanism. **Before J103-A5:** **the reference answers `checkout` and the port REFUSES — the second refusal difference, and the same companion.** The reference identifies the package from the distributions on `sys.path` and needs no manifest beside the running file, so the absence of any installer record is positive evidence of a checkout. The port has no equivalent index: without a `package.json` above the running file it cannot name the package at all, and `checkout` answered there would be a guess about which package this even is. Ruled by `install: a running file no package.json owns is `checkout` on the reference and refused by the port`, with the refusal bit pinned per side by the same literal case as the row above. |
| an entry an older release wrote for this launcher (#316 J103-A5) | **ONE RULE, EACH RUNTIME'S OWN HISTORY.** The generated `install` replaces, without `--force` and with the line `  upgrade: replaced the entry an older bantamkit wrote here, which ran <command>`, an existing entry that is exactly what an older release of THIS runtime wrote for the launcher running now and differs from this run's only in its command. Which commands those are is the adapter row `olderCommands` (`hostinstallseams.ts` / `_older_commands`): on Python, from a virtual environment, the base interpreter `this_command()` resolved the venv's link to until J97-L (row 109), args `-m bantamkit.mcpserver`, and only when that base interpreter cannot import bantamkit (#316 J103-AX, J103-AR M1: `_base_can_import`, one bounded `-E` probe; the same bytes are what this release writes from a base interpreter that can, which works and refuses as any other entry; measured with a user-site install under a scratch HOME: replaced on 02eeb21c, refused now; `test_the_base_probe_answers_from_the_interpreters_own_path`, the third run of `test_a_real_venv_migrates_the_entry_its_base_interpreter_wrote`); on Node none, read off `git log` over `thisCommand` (v0.29-v0.33 wrote `npx -y bantamkit-mcp`, other args; v0.34.0 on, `<execPath> <cli.js>`, this release's spelling). Python moved (migration row 165); no npm answer moved. Hook entries had no such defect: every hook command the Python package wrote names `bantamkit` and ends in ` --hook`, so `isLegacyOurs` already claimed one (measured on 2d1ad9e4 from a scratch venv: seven entries after `--install-hooks`, not eight). Pinned by `--suite install`'s four `install: … older …` cases over a real scratch venv. |
| the `registry` reason's middle clause (AS-7a) | **one clause, and it names the MECHANISM rather than rewording the finding.** Both sides explain why an ABSENCE is positive evidence of an index install, and the two absences are different files: the reference cites PEP 610 and `direct_url.json`, the port cites npm and `node_modules/.package-lock.json`. Copying the reference sentence verbatim would have a Node server citing PEP 610, which is how `git_commit` diverged on a noun. **What this row does NOT license:** the first clause and the closing sentence are byte-identical and are compared UNRULED by `install: the registry reason opens and closes identically on both sides`. Ruled by `install: the registry reason names PEP 610 on the reference and npm on the port`. |
| `--update`'s upgrade command (AS-7b) | **two registries, two package managers, and the one line that NAMES the command cannot be the same sentence.** `pip install --upgrade bantamkit` on the reference — through `sys.executable -m pip`, never a bare `pip`, because the server may run from a venv whose `pip` is not first on `PATH` and upgrading the wrong environment is a failure that reports success. On the port, `npm install --global bantamkit-mcp@latest` in the global tree and `npm install --prefix <root> bantamkit-mcp@latest` where npm itself wrote the `package.json`, which is a RECORD and not a preference: measured 2026-09-11 with npm 11.6.2, `npm install --prefix <dir> <pkg>` into a directory with no `package.json` beside `node_modules` PRUNES every sibling package (a two-package fixture came back with one), and that is exactly the global tree's shape. A naive `--prefix` port would have deleted the user's other global CLIs. The TEMPLATES around the command — `updating from the package index: {command}` and `the update command exited {code}: {command}` — are byte-identical. Ruled by `update: the upgrade command is pip on the reference and npm on the port` in `tools/conformance/suites/cli.mjs`; beside it, per arm, every line that does NOT name the command is compared as bytes, the report is asserted to still carry exactly one line that does, the refusal bit is compared for all 25 arms, and the two npm commands are pinned PER SIDE because the `--prefix`/`--global` fork exists on one runtime only and no differential can see it. **AMENDED 2026-10-14 (job65, J65-19, #128): both commands now name the version they COMPARED — `pip install --upgrade bantamkit==<latest>` and `npm install --prefix <root> bantamkit-mcp@<latest>` (with `--save-exact` where the prefix manifest pinned exactly, a fork the reference has no counterpart to and which is pinned per side) — never a bare name or `latest` resolved a second time, and both read the install back before printing `updated`: a manifest that does not report the compared version, or none readable, is the byte-identical `NOT_INSTALLED` refusal (`the update command exited 0 but did not install {latest}: {command}` …), exit 1. Measured against 0.35.7: the index stubbed to 9.9.9 and an npm that changed nothing printed `updated bantamkit-mcp from 0.35.7 to 9.9.9.` at exit 0. Driven in-process by the three `behind-but-…` arms (refusal bit, every non-command line, and `update/PINNED PER SIDE: the exit-0-but-not-installed refusal`), and as REAL PROCESSES by `update-registry` / `update-registry-lying-installer` in `cli.mjs`, both runtimes from a registry-shaped copy of this build with the package manager stubbed where each resolves it (`npm` on PATH, a `pip` package on PYTHONPATH): the stub log pins per side what was asked and the exact spec installed, the tree's version afterwards is read back per side, and the command line keeps this row's ruling. The same shape has the article fixed: `an ephemeral install`, never `a ephemeral` (#177), on both. |
| `--update`'s per-shape route sentences (AS-7b) | **the answer to "then how DO I update this?" names a package manager and the thing it updates, so three of the four differ.** `local-file`, `linked` and `checkout`: the reference names pip and a Python tree, the port names npm and a BUILT one — both of its tree rows end *"and rebuild it — dist/ is build output, so a pull alone changes nothing"*, because an editable Python install serves the `.py` files a `git pull` just changed and a Node install serves `dist/`. Copying the reference verbatim would hand a Node operator a remedy that exits 0 having changed nothing (the J46-4 defect). `registry` is absent from the table on BOTH sides on purpose: it is the one shape that has a route through this flag, so a sentence telling its operator to go do it by hand would be unreachable. Everything OUTSIDE the route clause — the program, both version numbers, the shape word and the handover sentence — is byte-identical, and the fifth arm (a shape word the table has never heard of) is identical end to end. Ruled by `update: the local-file, linked and checkout routes name pip and a Python tree on the reference, npm and a BUILT one on the port`; the non-ruled companions beside it compare the NO_ROUTE frame as bytes on all four route arms and the refusal bit on every arm, because a ruling proves the two sides still DIFFER and never that both still refuse. |
| `--update`'s `ephemeral` route (AS-7b) | **a CORRECTION, not a translation, and the one row in this table where the reference is wrong and the port is right.** The reference says an ephemeral environment is discarded and *"the next run fetches {latest} by itself"*, which is true of `pipx run` and `uvx`. It is FALSE of an npx cache: `runtime-ts/README.md#silent-version-float` measured that `npx -y bantamkit-mcp` resolves `latest` ONCE and caches it, so two people with byte-identical config can be running builds resolved weeks apart. The port therefore says the next run serves the same cached version unless the host command line asks for `bantamkit-mcp@latest`. Making the port's row a translation of the reference's would make it false; correcting the reference's row instead would make IT false, because a `pipx run` environment really is discarded. So the two sentences are true of two different caches and the difference is registered rather than resolved. Filed separately from the row above so that a future PEP-440-shaped fix to the other three routes cannot quietly carry this one along with it. Ruled by `update: the ephemeral route is a correction — the reference promises a fresh resolve an npx cache does not do`; the NO_ROUTE frame around it is compared as bytes and the refusal bit unruled, beside it. **EXTENDED J51-5 (`01cee52`): from an `npx` cache WITH a kept install, the port does not refuse at all — it updates the kept install.** Since J51-4 a host does not launch the cache: `--install` recorded the kept install at `<homedir>/.bantamkit/mcp` (row above). So the port's `runUpdate` checks for it before refusing, and when its manifest reports a non-blank version AND npm's `package.json` sits at the prefix (without that file `installEnvironment` reads the global tree and would render `npm install --global`, which updates a different install — so the refusal stands), it takes the registry route: the kept version is the one compared and printed, `npm install --prefix <kept> bantamkit-mcp@latest` runs, exit 0. The refusal and its correction sentence above are what an `npx` cache WITHOUT a kept install still gets, unchanged. The reference never derives `ephemeral` and keeps no install, so handed that shape it refuses whether or not a kept install sits in HOME. The job51 prep probe measured the target route for real: a prefix install aged to 0.32.1 took `--update` to `updated bantamkit-mcp from 0.32.1 to 0.33.0.`, exit 0, with a 12-tool handshake after. Ruled in `tools/conformance/suites/cli.mjs` by `update-dispatch/ephemeral-with-a-kept-install: the reference refuses an npx shape, the port updates the install --install kept`, over the exit code and stdout, with the shape, the index and the installer handed in on both sides and each side's HOME seeded with the same kept install. Unruled beside it: `…: the port's report is the registry route's report — every line not naming the command, against the reference's `behind``; `…: the reference's answer is its no-kept-install answer, byte for byte`; `…: PINNED — the port's report names the kept version and prefix, never the running one, against this file`; and, because this is a refusal on one side, `update-dispatch/PINNED PER SIDE: the exit code of every arm, and the kept-install arm is the one that differs`. |
| `prepack` compiles on Node and hatchling has nothing to compile (job56) | **not a behaviour difference — a packaging one, and it is the reason the two published 0.35.0 artifacts disagreed.** `runtime-py` ships `src/` into the wheel verbatim: there is no compile step, so there is no COMPILED artifact that can go stale, and `hatch_build.py`'s whole packaging job is vendoring the repository-root asset pack — which it does by SEARCH, not by a static path, and that search is the one place the Python half can go stale at all (attacked and measured in the J56-4 clause below; read that before treating this sentence as absolute). `runtime-ts` compiles, and `dist/` is gitignored, so it survives a checkout — compile at one commit, check `src/` back to another, and the tree is silently inconsistent with itself. MEASURED 2026-09-19: `bantamkit-mcp@0.35.0` on npm serves **12** tools over real stdio and `bantamkit[mcp]==0.35.0` on PyPI serves **14**, the same first twelve names in the same order, missing `work_plan` and `shiftwork_plan` — which are present in the npm tarball's `assets/tools/*.json` and in none of its 37 `.js` files, the fingerprint of current assets vendored over an older build. Closed on the Node side by `runtime-ts/scripts/build-for-pack.mjs`, which `prepack` runs before `sync-assets`; the Python side gets NO counterpart, and that is the divergence this row records. There is no `ruling:` case, because a ruling pins a sentence two runtimes print and neither runtime prints anything here: the gate is `tools/conformance/npx-cold-start.mjs`, which packs for real and drives the tarball over stdio, and it was demonstrated RED (2 failed checks, naming both missing tools) on a worktree whose `dist/` predates `work_plan` and GREEN (0 failed checks) on the same worktree once `prepack` builds. See `.shiftwork/notes-job56/`. **EXTENDED J56-3: the publish-time gate is Node-only too, and for a second reason — npm has a hook and the Python toolchain has none.** `runtime-ts/package.json`'s `prepublishOnly` runs `scripts/gate-before-publish.mjs`, which runs the install gate and refuses the publish on a non-zero exit; measured with npm 11.6.2, a failing `prepublishOnly` stops `npm publish` before `prepack`, before any tarball is cut and before the registry is contacted. There is no counterpart on the Python side because there is nowhere to put one: `twine upload --help` (twine in this repo's venv) offers no hook of any kind, and `hatchling`'s hooks — `runtime-py/hatch_build.py` is one — run at BUILD time, where the artifact under test does not exist yet. The Python half is covered by the release pipeline running its gates before it calls `twine`, which is a procedure rather than a hook — and that asymmetry, not a difference in behaviour, is what this clause records. **EXTENDED J56-4: the row was attacked rather than restated, and it survives with one clause corrected.** Seven attacks, each run by BUILDING a wheel from a deliberately inconsistent tree, installing it into a throwaway venv with the `[mcp]` extra and driving `initialize` + `tools/list` over real stdio; full commands in `.shiftwork/notes-job56/J56-4-python.md`. What HELD: every input to the wheel is tracked (93 of 93 asset files, nothing untracked under `runtime-py/src` but `__pycache__`), so a checkout moves `src/` and the pack together — the control is the exact mirror of J56-1's rig, where building at HEAD and then checking back to `ff23b25` in the same tree produced a COHERENT 12-tool wheel (old code AND an 18-file pack with no `work_plan.json`), not Node's old code under a current pack; `__pycache__` ships in neither artifact (0 members); a leftover `build/` cannot reach the wheel (`packages = ["src/bantamkit"]` bounds it) though it DOES ride along inside the sdist, being neither tracked nor gitignored; `*.egg-info/` reaches neither. What FELL, and is the reason the opening sentence above is now hedged: `hatch_build.py:locate_asset_pack` prefers `runtime-py/_assets/` over `../assets`, so a pack planted there wins over the commit's. Planted SHORT, the build still succeeds and the wheel pairs HEAD's `src/` with a pack missing `work_plan.json` — but the server then REFUSES TO START, naming the file (`tool asset not found: …/bantamkit/assets/tools/work_plan.json`), and `runtime-py/tests/test_packaging.py` goes red (2 failed). Planted CONTENT-stale — the same filenames, one manifest's bytes from elsewhere — the build is green, the packaging gate is green (it compares `shipped >= expected` over NAMES), and the installed server advertises the stale description and input schema over stdio with 14 tools and no error. That is the Node defect wearing Python clothes, and it is registered as debt rather than fixed here: `test_packaging.py` comparing per-file sha256 would close it, and changing a gate is the orchestrator's call, not this unit's. It stays LATENT because nothing in this repo creates `runtime-py/_assets/` — measured over four `python -m build` runs, the only thing a build leaves behind is `__pycache__/` — and because `_assets/` is not gitignored, so a stray one shows as `?? runtime-py/_assets/`, where `runtime-ts/dist/` is ignored and invisible. Separately, the PyPI publish path accumulates: `python -m build` does not clean `dist/`, `dist/` and `dist-*/` are gitignored, `twine check` reports `PASSED` on a 0.34.2 wheel sitting beside the 0.35.0 one (it validates metadata, never currency), and `docs/install.md` step 4 says only "`twine upload` the wheel and sdist" — so a release script must build into a clean directory and upload by exact filename, never a `dist*/` glob. The live `runtime-py/dist/bantamkit-0.35.0-py3-none-any.whl` was compared member by member against the working tree and matches it byte for byte (0 differing `.py`, 0 differing assets), so nothing stale is sitting there today. |
| the update record's registry key, read AND written (J57) | **two registries, one file, and each runtime reads its own half — the same genuinely-different-object as `--update`'s index URL, not a new kind of one.** `<homedir>/.bantamkit/update-check.json` carries BOTH indexes — `{"npm": {"package": "bantamkit-mcp", "latest": …}, "pypi": {"distribution": "bantamkit", "latest": …}}` — because npm and PyPI can disagree at one version number, and job56 shipped a day where they did. `updatecheck.KEY` is `pypi` on the reference and `npm` on the port, so each runtime compares the version it is RUNNING against the index its own install came from; a single shared key would have one of the two reporting the other ecosystem's version as its own. The WRITER half diverges with it and for the same reason: `selfupdate.record_update` fills `pypi` and names a DISTRIBUTION, `selfupdate.recordUpdate` fills `npm` and names a PACKAGE, and each leaves the other's entry exactly as found — neither name is a translation of the other. Pinned by three `ruling:` cases in `tools/conformance/suites/updatecheck.mjs`: the key constant, the default-key answer on the three arms where the two registries disagree, and the `{key, field}` each writer produces. **What does NOT differ is the larger half and is compared unruled, under BOTH keys:** every one of 42 arms — all five states, every malformed shape, the loader's three outcomes, the five sentences byte for byte, the rendered lines, the record path's suffix, and that a read creates nothing — is asked of both runtimes under `pypi` AND under `npm`, and the two answers must be equal field for field. There is NO refusal bit to compare here, and that is not an omission: neither runtime refuses anything on this surface — every malformed shape is a state with its own sentence — so the companion the rule asks for takes the form above instead, plus a per-side pin that not one shape RAISES on either side. J57-5, 2026-09-19. **AMENDED 2026-09-21 (job62, J62-13): the WRITER half's “leaves the other's entry exactly as found” was true of the entry's BYTES and false of the fact about it.** Each writer also stamped the record's own `checked_at`, which is the fallback dating every entry WITHOUT a stamp of its own — so `--update` on one side re-dated the OTHER registry's untouched number by a check that never asked that registry. Measured on this branch, one file, two readers, after a Node `--update` took `npm` from 0.30.0 to 0.36.0 and left `pypi` at 0.30.0 from three weeks earlier: the reference said `update: bantamkit-mcp 0.30.0 is current as of 2026-09-20.` while the port correctly said an update was available. **The record now carries two stamps and this row's divergence is UNCHANGED by it:** an ENTRY's `checked_at` is when that registry answered, the RECORD's is when a writer refreshed the record as a whole, and each runtime still writes only its own key and still names its own registry's noun. What changed is that `record_update`/`recordUpdate` stamp their OWN ENTRY and never the record's — the same change on both sides, so it is not a new divergence and gets no ruling. The unruled table grew with it: 50 arms over 38 records (was 42 over 32), including the partial-probe record where one key is stamped and the other is not, and where the DATE in the sentence is key-sensitive although the state is not. The merge literal now pins that the record's stamp does NOT move, and the fresh-record bytes pin that a `--update` record has no record-level stamp at all; both were seen red against the defect restored on one side and on both. `docs/hooks.md`, *Two stamps, and which one dates which number*. |
| the update command `bantamkit_status` prints (job66, #171) | **each runtime names its own interpreter and entry point, because the command must run the install that answered.** The `available` sentence is byte-identical on both sides and carries `` `{command}` ``; the reference fills it with `"<sys.executable>" -m bantamkit.mcpserver --update` and the port with `"<process.execPath>" "<dist/cli.js>" --update`. WAS: the bare `bantamkit-mcp --update` on both sides, which a pip venv or an npm kept install puts on nobody's PATH, so it answered `command not found` from a GUI-launched host's shell (`PATH=/usr/bin:/bin`). Not a refusal, so no refusal-bit companion: the companions are the command PINNED PER SIDE to a literal built from the interpreter each side runs under, a per-side literal that it starts with a quoted absolute path, and the command RUN per side from `/bin/sh` with only `/usr/bin:/bin` on PATH (`-h` swapped for `--update`). Ruled in `tools/conformance/suites/updatecheck.mjs` — `updatecheck: the update command — each runtime names its own interpreter and entry`; every rendered line is compared with each side's own command masked to `<command>`. The hook's stale-install line (row below) prints `process.execPath` the same way. |
| the hook's `nativeError` (job62) | **NOT FORCED; EQUAL SINCE J103-A2 (2026-12-11, owner's 1.0.0 definition).** Both runtimes log CPython's `str(OSError)`: Node's hook `message` (`hookmessage.ts`) restates a libuv error through `asPyOSError` (`pyOSErrorMessage`, `memory/pyfs.ts`), so the missing-directory export logs `[Errno 2] No such file or directory: '<dir>/alpha.md'` on both (Node moved; it logged `ENOENT: no such file or directory, open '<dir>/alpha.md'`; CHANGELOG npm 62). `hooks.mjs`: `native-missing-dir: nativeError, CPython’s OS sentence on both`, its per-side literal, `native-missing-dir: every native* field agrees`; the refusal-bit cases stay. The claim below that neither runtime can produce the other's sentence without hand-rolling a `strerror` table was wrong: `pyfs.ts` already carried CPython's table. The ruled text, kept as the record: **both refuse, and the sentence after the refusal is each standard library's own.** When `SessionStart` exports bantamkit's project fact descriptions into Claude Code's own auto-memory (see `docs/hooks.md`, *Exporting into the host's own auto-memory*), branch 1 of the resolver — `CLAUDE_COWORK_MEMORY_PATH_OVERRIDE` — is taken UNVERIFIED, because it is the host's own top-precedence branch and bantamkit does not get to second-guess it. So an override naming a directory that is not there is the one shape in which the export's write fails. Both runtimes then export nothing, create nothing, record the failure in the `SessionStart` log line's `nativeError`, emit their one JSON object and exit 0. The sentence is the one each language spells for a single failed `open()`: CPython's `[Errno 2] No such file or directory: '<p>'` on the reference, libuv's `ENOENT: no such file or directory, open '<p>'` on the port. Neither can produce the other's without hand-rolling the other's `strerror` table, which is the same class as the three `open()` rows already in this table, and inventing a third wording would throw away the errno the reference gives a reader. The field is LOG-ONLY: it never reaches stdout, so nothing the model sees moves with it. Ruled in `tools/conformance/suites/hooks.mjs` as `native-missing-dir: nativeError carries each runtime’s own OS sentence`. **Because a ruling only proves the two sides still DIFFER and never that either still refuses**, beside it unruled: `native-missing-dir: the refusal BIT — both log an error, export nothing, exit 0, emit one object`; the same bit against a literal, per side (`{errorPresent: true, exported: 0, files: 0, indexLines: 0, bytes: 0, exit: 0, stdoutObjects: 1}`), because a differential over a bit is blind to both sides losing it at once; `native-missing-dir: every other native* field agrees, with the ruled sentence masked`; and `native-missing-dir: A created no directory`, per side, read before the bed is restored — `mkdir` is precisely what the export must never do, and a runtime that made the directory would turn this scenario into a successful export next session. That last pair is not decoration: J62-8 mutated the port to `mkdir` the missing directory and the refusal bit, its literal and the no-directory case went red while the RULING went MALFORMED rather than red. The ruling could not have caught it alone. |
| the compact report's cut, at 600 and at 400 (job62 row 7) | **REPAIRED; EQUAL SINCE J103-A2 (2026-12-11).** Node cuts by code point: the generated dispatch calls `pysem.pyCut(out, 600)` / `pyCut(out, 400)` (CPython's `out[:n]`), and the `hookio.ts` adapter row `cutOut` and its Python half are deleted (ts2py compiles the code-point form). Over the eight-emoji bed `additionalContext` is 667 code points on both (Node 659 before) and the log's `out` 400 on both (392 before); CHANGELOG npm 60. `hooks.mjs`: `row7: the compact report cut into additionalContext — 600 code points on both`, ``row7: the same cut in the log record’s `out`, at 400``, per-side literals 600 and 400, `row7: every field of the auto-compact record agrees`. The row as it stood, kept as the record: **A DEFECT RECORDED SO IT CANNOT BE LOST — NOT a permitted difference, and the only row in this table that is asking to be deleted.** `out.slice(0, 600)` counts UTF-16 code units where `out[:600]` counts code points. It is the cut the `PostToolUse[memory_save]` hook arm puts on the compact child's report before embedding it in `additionalContext`, and again at 400 on the same text in the hook log's `out`. **The first draft of this row said “astral characters only, and the compact report has none”, so the divergence was latent. That half was wrong, and J62-8 measured it wrong**: the report prints the STORE PATH twice, and a project directory is a name the operator chose. MEASURED 2026-09-20, driven over a project directory holding eight emoji with `--index-budget 300` pinned in `.mcp.json`: `additionalContext` is **667 code points on the reference and 659 on the port**, the log record's `out` **400 against 392**, and the port's text is a strict PREFIX of the reference's — the two differ only in where they stop. Eight astral characters in the path, eight code points of the model's context silently dropped on the port, on stdout, today. The repair is one line per runtime (`[...out].slice(0, 600).join('')` on the port, or the mirror on the reference) and under CLAUDE.md it lands in BOTH or in NEITHER; when it lands, the two rulings below go STALE and redden and the four per-side literals redden with them, and **that pair of failures is the design, not a regression**. Ruled twice in `tools/conformance/suites/hooks.mjs`: `row7: the compact report cut into additionalContext — 600 code points against 600 UTF-16 units` and ``row7: the same cut in the log record’s `out`, at 400``. Unruled beside them: `row7: the divergence is a cut point and nothing else — the port’s text is a prefix of the reference’s` (`{prefix: true, shorterByCodePoints: 8}`); four per-side literals over what survived each cut (600 against 592, 400 against 392); a per-side precondition asserting eight astral characters in front of both cuts and both cuts fired; and ``row7: every other field of the auto-compact record agrees, with the ruled `out` masked``. The bed is built so the cut lands INSIDE the archived-names block, before the `restore one with:` line, which keeps the memory CLI's already-ruled `prog` divergence (the row above, *the memory CLI's `prog`*) out of the compared bytes entirely; a later unit that widens the bed inherits that substitution. One trap recorded with it, because it cost a wrong conclusion: `String.prototype.length` counts UTF-16 code units, so a draft of these literals measured the reference's 400-code-point cut as 408 and concluded the REFERENCE was wrong. The suite now counts with `[...s].length` through a named helper carrying that incident in its docstring — a suite about a code-unit/code-point divergence must not itself count in code units. |
| the hook's stale-install line, and the probe that feeds it (job62) | **the port emits one line at `SessionStart` that the reference cannot, and the reference does not pretend to.** `docs/hooks.md`, *The stale-install signal*: when the kept npm install under `~/.bantamkit/mcp` is behind the package index, the port appends one line to `additionalContext` naming that install and `"<process.execPath>" "<kept cli.js>" --update` (job66/#171; it named the bare `bantamkit-mcp --update` until 2026-09-26 and the bare `node` until job66). The reference appends nothing, because the line is decided through `updatecheck`'s reading of the kept install that `npminstall.ts` makes, and there is no Python counterpart to that under the pure-node-install ruling (`public-install-is-pure-node-by-ruling`); the detached writer, `tools/hooks/update-probe.mjs`, ships in neither artifact. MEASURED 2026-09-20 in a throwaway `HOME` seeded with a kept install at 0.35.1 and an `~/.bantamkit/update-check.json` naming 0.36.0: the port's `additionalContext` carries the toolbox line plus the stale-install line and logs `{updateState: "available", updateProbe: "fresh", updateBytes: 262}`; the reference's carries the toolbox line alone and logs `{updateState: null, updateProbe: "node-only", updateBytes: 0}`. This is a REFUSAL and not a spelling, and it is a difference the model can see, so under CLAUDE.md it owes a `ruling:` case AND a second non-ruled case comparing the “did it emit an update line at all” bit. **NEITHER EXISTS. That is stated here rather than hidden: this row is currently held by a sentence, not by a rerunnable gate, and the numbers above are a hand probe rather than a case.** It is the one row job62 added that `node tools/conformance/run.mjs --all` does not hold; the two cases belong to whichever unit next touches `hooks.mjs`. **AMENDED 2026-09-20 (job62, J62-10, review): the debt above is DISCHARGED — this unit was the unit that next touched `hooks.mjs`, so it wrote the cases rather than passing the row on again.** `tools/conformance/suites/hooks.mjs` now carries a `stale-install` scenario: a bed seeding, into each side's own throwaway `HOME`, a kept install at 0.35.1 and an `~/.bantamkit/update-check.json` naming 0.36.0 with `checked_at` stamped NOW — inside the 24 h TTL on purpose, so the probe reports `fresh` and the adapter spawns no detached child on the machine running the gate. Four cases: the injected `SessionStart` block, **ruled**; the same block with the update line removed, compared **unruled**, which is the half the ruling does not license; and the bit PINNED PER SIDE, `{updateState: null, updateProbe: "node-only", emitsUpdateLine: false, updateBytes: 0}` on the reference against `{updateState: "available", updateProbe: "fresh", emitsUpdateLine: true, spawnedNothing: true}` on the port. **The companion shape is NOT `nativeError`'s, and the row is the reason why:** there both sides refuse, so the refusal bit is the SAME on both and a differential over it is the companion; here exactly ONE side emits, so a differential over the bit could only ever be red and the honest companion is the bit pinned per side. `updateBytes` is pinned only on the reference, where it is 0; on the port it counts a line carrying an absolute path and is therefore a function of where the scratch directory landed. A precondition case stops the suite with *"stale-install bed did not arm"* if the port ever emits nothing, so the bed cannot silently become one where the two agree for the wrong reason. Red shapes run before committing: the port stopping emitting fires the precondition; a port that rewords the toolbox line reddens the unruled companion while the ruling stays green; the reference renaming `node-only` reddens its own per-side literal. |
| a prerelease version's spelling (job68 J68-12) | **one version, two registry spellings, and each runtime reports its own registry's.** PyPI requires PEP 440 and npm requires semver, so a prerelease cannot be one string on both: `runtime-py/src/bantamkit/__init__.py` declares `0.37.0b1` and `runtime-ts/package.json` declares `0.37.0-beta.1`. Each runtime reports the spelling of the registry it was published to — in `serverInfo.version` and in `build_identity`'s `version` — because a client that compares that number with its own registry (`pip index versions`, `npm view`) must find it there. Rewriting either side to the other's spelling would make one runtime report a version its own registry cannot carry. The two are ONE version after `tools/release/publish.sh`'s `map_pep440_to_semver` (`aN` → `-alpha.N`, `bN` → `-beta.N`, `rcN` → `-rc.N`), and a STABLE version is still byte-identical. User ruling 2026-10-15. Gated by `tools/conformance/suites/version.mjs` over fixture trees (no manifest is bumped): the prerelease `ruling:` cases pin that the two spellings DIFFER, a non-ruled case beside each pins that the reference's answer mapped through `publish.sh`'s mapping is byte-identical to the port's, per-side literals pin each spelling, a stable `0.36.0` is compared byte for byte, and `pep440ToSemver` is checked against the script's own function. `test_version_agreement.py` and `packaging.test.mjs`'s `the two version declarations agree` compare the declarations the same way, `wire`'s `build_identity: version agrees` and `cli`'s four `…/handshake` frame comparisons map the reference's `version` before comparing, and `server.test.mjs`'s status-report line compares against `package.json`'s own version instead of a stable-only `\d+\.\d+\.\d+` shape. |
| a rotated log segment's raw `.gz` bytes (job69 J69-1, #204) | **two zlib builds, one decompressed stream.** `LogSegment.rotate` gzips the live file on both runtimes with a zero header mtime, but CPython's `gzip.compress` writes XFL 2 / OS 255 at level 9 and Node's `zlib.gzipSync` XFL 0 / OS 3 at level 6, so the deflate streams and two header bytes differ. Either runtime reads the other's segment, because both read through a full gunzip. `storage-log` carries one `ruling:` case on the raw bytes and compares every segment's DECOMPRESSED bytes as non-ruled cases beside it; a per-side literal pins `1f 8b 08 00` and the zero mtime, so neither side can satisfy the ruling by writing something that is not gzip. Pinning the bytes would mean shipping a deflate implementation in one runtime. |
| a caller's float or integer-like key on a `LogSegment` line (job69 J69-4, #204) | **CLOSED BY G2 (J88-2).** The reason below ("Python would have to emulate `JSON.stringify` in a third serialiser") is gone: `bantamkit.storage.logsegment` now runs the generated `dumpsLine`, which IS `JSON.stringify`, so both runtimes write `{"1":2,"b":1,"f":1,"e":1e-7,"ts":"n"}` for the caller object below and `storage-log`'s case agrees, its bytes pinned by one literal per side (`LITERAL: both spell the caller numbers as JSON.stringify`). The moved Python answers are in *Generated modules*, G2. Was: **the object a caller hands `LogSegment.append` is serialised as given, by each runtime's own serialiser.** `json.dumps` keeps `1.0` and writes `1e-07` and keeps insertion order; `JSON.stringify` writes `1` and `1e-7` and moves an integer-like key (`"1"`) ahead of every other key. A line both runtimes append to the same file can therefore differ in spelling while reading back to the same values. Normalising was considered and refused: the Node side cannot recover `1.0` once JavaScript has parsed it, so the only possible normal form is Python emulating `Number.prototype.toString` and V8's key order inside `dumps_line`, a third serialiser to keep true, for inputs none of the three logs on `LogSegment` produces from its own code. The usage ledger writes strings only and spells its folded weight itself with nine fixed decimals; the hook log writes ints, strings, bools and lists; the event log writes a closed set of tokens, ints and bools. The one route in is a host-echoed hook field (`session`, `source`), which diverged the same way before #204, because each runtime parses the host's JSON its own way. `storage-log` carries one `ruling:` case on the bytes of `{"b":1,"1":2,"f":1.0,"e":1e-7}` built in code on each side, a non-ruled `read` beside it (the values agree), and a per-side literal for each spelling, so a change to either side's serialiser reddens. |
| `client` — Node's OpenAI-compatible client (job73 C2, #206) | **a subset, and one library's words.** `runtime-ts/src/client.ts` ports only what the #206 drafter calls: `OpenAICompatible(baseUrl, model, {apiKey, timeoutMs, maxRetries, seed})` and `chat(messages, {responseFormat})`. Not ported, because no #206 surface reaches them on either runtime: tool definitions and `tool_calls` parsing, the declared `context_window` and its `VOID` verdict (with no window Python answers `UNREPORTED`/`UNCHECKED`, and so does the port), and `close()`/the context manager. Everything else is shared and compared unruled by `tools/conformance/suites/llm-client.mjs`: the request bytes, the retry count and waits, the `response_format` drop, and every sentence, including the four Python lets escape `chat` (`JSONDecodeError`, `TypeError`, `AttributeError`, `UnicodeEncodeError`) and a read timeout's `timed out`. **The one ruling:** the text after `chat failed after N attempts: ` when the failure is the HTTP library's own — refused (`[Errno 61] Connection refused` vs `connect ECONNREFUSED <addr>`; httpx's errno is the platform's) and a peer hanging up (`Server disconnected without sending a response.` vs `socket hang up`). Two `ruling:` cases pin that they differ; two unruled companions compare that both refuse with `TransportError`, the same prefix and the same number of requests. |
| `skillfile` — a `SKILL.md` metadata value nested below one level (job73 C1, #206) | **RETIRED (#316 G6, J94-4) — both runtimes now refuse the file with the same sentence, compared unruled.** The Python skill file is generated from `skillfile.ts` and reads its frontmatter with the codec alone (no PyYAML fallback; owner rulings 2026-11-29 and 2026-11-30, Python as Node), so a nested `metadata` value answers `SKILL.md frontmatter is not a readable mapping` on both sides (since J103-B6 through `parseFrontmatterFlat`, the language the codec had before it widened for the fact-file round trip, so this answer did not move), where the 0.40 Python's `validate` answered `metadata <key> must be a string` (`CHANGELOG.md`, *Changed (Python)*, entry 41). `--suite skill-file` keeps the two inputs as agreeing `nested metadata (was ruled): …` cases with a literal per side. The row used to read: **the same reader boundary as `hooks/native-mirror-ruled`, met by a new file.** `skillfile.parse_skill` reads a skill's frontmatter with the memory store's reader on each side (`yaml.safe_load` + `well_formed_frontmatter`; the port's `parseFrontmatter`). A `metadata:` value that is itself a block mapping or an indented block sequence is read by PyYAML, so `validate` answers `metadata <key> must be a string`; the port's reader refuses every shape it does not implement (#120's standing ruling, the same one that skips such a native file in the mirror), so `parseSkill` refuses the file with `SKILL.md frontmatter is not a readable mapping`. Both sides REFUSE the skill; only the sentence differs. Every shape bantamkit itself writes (`render`: one level of double-quoted strings) and every one-level non-string value (int, bool, null, date, flow list) is compared unruled. Extending the port's reader was tried in C1 and reverted: it changed `hooks/native-mirror-ruled`, which the user ruled. Gated by `tools/conformance/suites/skill-file.mjs`: two `ruling:` cases, a refusal-bit twin for each (`not a valid skill` on both sides) and a per-side literal for each answer. **Not part of this ruling (job73 C8): the shapes the port's reader refuses wherever they stand** — a flow mapping (`metadata: {}`, `{k: 1}`, one under a key or inside a flow sequence), an anchor, an alias, a tag, a directive. PyYAML read them, so a draft holding `metadata: {}` passed the gate in Python and failed it in Node. `parse_skill` now refuses each from the scanner's own tokens with the port's sentence, so both sides give the same verdict and the `skill-file` cases compare it unruled. **Inherited, not re-ruled (job73 C14):** the `[skill]` recall layer reads every `SKILL.md` through `parse_skill`, so a skill holding a nested `metadata` value is skipped on BOTH sides and named in `skipped` with each side's own sentence above; the `skill-layer` fixture leaves that shape out, and the drafter's gate refuses such a draft on both sides before anything installs it. |
| fact-file frontmatter: a nested value in a hand-written key (#315, J86-4) | **WAS a difference — node threw where python wrote; now byte-identical, with two edges node refuses by name.** A hand-written key rides in `Fact.extra` and is written back on every rewrite (#199 Task 6). runtime-py's `_fact_text` (`yaml.safe_dump(sort_keys=False, allow_unicode=True)`) writes a nested `metadata:` mapping; node's `formatFact` threw `cannot emit object for key metadata`, so a recall stamp failed on 478 of the 495 Claude Code native memory files J86-2 measured (`nested-map-rewrite` in `tools/conformance/suites/ts2py-codec.mjs`, no row here). NOW `safeDumpMapping` (`runtime-ts/src/memory/pyyaml.ts`) walks PyYAML 6.0.3's own emitter states for lists and plain-object mappings at any depth: indentation, `- ` items at a nested key's column (`indentless`), `{}` and `[]`, scalar quoting and the 80-column wrap at depth, key order, and — at the root too — a key PyYAML cannot write simple (123 codepoints or more, empty, or multi-line) as `? key` / `: value`, where node used to write such a ROOT key as a simple key PyYAML never writes. **Still refused on node, by name (`cannot emit ...`), where PyYAML writes:** a list or mapping that appears twice in one document (PyYAML writes an `&id001` anchor and a `*id001` alias) and an array-index key in a nested mapping (JS's `Object.entries` lists it first, so the object no longer holds the order PyYAML writes). Reason: neither can be reproduced from a JS value, and node's own reader yields neither (no alias, no key starting with a digit), so no file the node store reads reaches them; python reaches them only through a PyYAML read, which is the fallback J86-3 owns. **A round-trip asymmetry, registered, not widened:** node now WRITES shapes its reader still refuses under #120's standing ruling — a mapping or a block sequence below one level of nesting, a mapping inside a list, a flow `{}`, a `? ` key (each refused by name, none misread) — so a file carrying one is written alike by both and read back only by python. **CLOSED by J103-B6 except `{}`** (*J103-B6: the codec reads back what it writes*): since J103-B1 python read with the codec too, so both refused; the reader now takes every block shape the writer emits in a hand-written key. `{}` stays refused (#120's ruling names it), as do an array-index ROOT key and a collection inside a key the store owns, both stopped for the owner. Gated by `tools/conformance/suites/codec.mjs` (`emit nested/*`: 12 shapes byte for byte; for each refused edge a `ruling:` case, a per-side node-refuses case and a per-side python literal) and by `ts2py-codec`'s `nested-map/py=node` on the fuzz and the real stores. |
| `jobbudget` — a token figure or limit beyond 2^53, or spelled `1e20` (J87-1F, #316) | **WAS RULED AS NODE (a figure is a double) — CLOSED by #316 G1 (J87-3); now agreeing, so no ruling.** Before: the hand-written Python kept the exact integer (`9007199254740993`; `int(1e20)` prints `100000000000000000000`), Node held the nearest double (`9007199254740992`, spelled `9007199254740992.0` by `fromJs`; `1e+20`), so `spent`/`remaining`/`affordable` and the refusal's count differed by the rounding. After: Python runs `_generated/jobbudget.py`, compiled from `jobbudget.ts`, and `bantamkit.jobbudget` lifts its answer as `fromJs` does (`_js_py_value`: a safe integer is an `int`, any other number a `float`), so both answer the double, byte for byte. Pinned by the four `double:` cases of `node tools/conformance/run.mjs --suite jobbudget` and their per-side `literal: double:` views; until J87-3 they were `ruled:` cases, which went stale (10 failures) the moment Python switched. |
| `jobbudget` / `shiftwork_plan` — a `job.budget` limit spelled `5.0` (J87-1G, #316) | **WAS RULED AS NODE (a figure is a double) — CLOSED by #316 G1 (J87-3); now agreeing, so no ruling.** Before: the checkpoint schema types each dimension `integer`, which accepts an integral float on both sides, so `5.0` reached the view; the hand-written Python kept the float it decoded (`"limit": {"tokens": 5.0}`, `"remaining": {"tokens": 4.0}`, `"affordable": 4.0`), while Node's `toJs` held the number `5` and `fromJs` gave it back as the int `5`. After: the generated module's view, lifted as `fromJs` lifts Node's, answers `5` / `4` / `4` too. Pinned by `double: a token limit written 5.0` and `checkpoint limit 5.0: job.budget.<dim> = 5.0` (tokens, units, wallclock_ms) in `--suite jobbudget`, plus per-side `checkpoint limit 5.0 spelled:` literals holding each side to `5` and to accepting the limit. |
| `pricing` — a model named `toString`, `constructor`, `__proto__`, `hasOwnProperty`, `valueOf` (any `Object.prototype` name), and a price table naming a model `__proto__` (J87-3F, #316) | **WAS a difference — fixed in both runtimes; now agreeing, so no ruling.** Before (J87-3 measured): Node's `table.rates?.[model]` read the inherited member, so such a model that the table does not hold was priced at $0.00 with `rate: {}` for an all-zero usage, and refused with `rate for model 'toString' does not price 'input_tokens' ...` otherwise, against property 3 (a missing rate is never a zero); the Python shim kept the hand-written `no rate recorded for model '<name>'` by special-casing the lookup (`_inherited_lookup`). A table whose `rates` names a model `__proto__`: Node's `built[model] =` set the prototype, so the model vanished from the loaded table (it was still priced, through the prototype); the generated Python raised a ts2py `TypeError` (assigning `__proto__` is outside the subset) out of `validate_price_table` and `load_price_table`. After: `pricing.ts` looks a model up by own key (`Object.hasOwn`) and builds `rates` with `Object.fromEntries` (an own data property per model, `__proto__` included); the regenerated `_generated/pricing.py` lowers both through `_js_object_has_own` / `_js_object_from_entries`, and the shim's workaround is deleted. Both runtimes: an `Object.prototype` name is an unknown model (`no rate recorded ...`), and a `__proto__` model is listed and priced like any other. Why fixed rather than ruled: Node's answer broke the module's own property 3, and no earlier ruling covered it (the orchestrator's J87-3 decision). Pinned by `--suite pricing` (`full rate: <name> is no model`, zero usage and tokens spent, for the five names; `table: a __proto__ model` and `... beside another`; four `__proto__ table:` priced cases; `load: proto.json`; per-side literals `an Object.prototype name answers "no rate recorded"` and `a __proto__ model is listed and priced`), 16 of them red against 25a7880f's Node. |
| `jobbudget` — a hand-edited ledger: non-finite figures, `-0`, strict unit identity, `__proto__` (J87-1F, #316) | **WAS a difference — fixed in both runtimes; now agreeing, so no ruling.** Before (J87-1 measured): a `tokens`/`duration_ms` of `Infinity`, `-Infinity`, `NaN` or `1e400` made Python raise `OverflowError`/`ValueError` out of every tool that reads the ledger, while Node booked `Infinity`, answered `NaN` in `remaining`/`affordable`, or refused with `budget wallclock_ms spent: Infinity of …`; `-0.0` made Node answer `per_unit -0.0`; Python matched an `uncommitted` event to its unit with `==`, so `null` matched a missing unit, `true` matched `1` and two equal object units matched, where Node's `===` did not; and a `__proto__` key set the prototype in Node's `pyjson.toJs`, so `'tokens' in line` read through it. After: a non-finite figure is one more value that is not a non-negative number and counts 0 (`_number` / `figure`, the rule a string or a boolean already had); `-0` is `0` in every view field; **Python changed to strict matching** (J87-1F's `jobbudget._same_unit`: a missing unit is not `None`, `bool` is not `int`, `str` is not `int`, a dict or list unit never matches, `1 == 1.0` still does; since #316 G1 (J87-3) the generated module's `===` is that rule); `toJs` makes `__proto__` an own key. A non-finite LIMIT needed no change: the checkpoint schema types each `job.budget` dimension `integer`, and both runtimes refuse `Infinity`/`NaN`/`1e400` there with the sentence a string limit gets (`checkpoint invalid: … inf is not of type 'integer'`), pinned per side. Pinned by `--suite jobbudget` (`hand-edited:`, `checkpoint limit:` and their per-side literals) and, for `toJs`, `--suite wire` (`pyjson-proto-key`). |
| `eventlog` — a `__proto__` key in a record's `detail` (J88-1 #5, #20; J88-1F, #316 G2) | **WAS a difference — fixed in Node; now agreeing, so no ruling.** Before: `recordObject` built the sorted detail with `sorted[key] = detail[key]`, a [[Set]] that on `__proto__` set the prototype, so Node wrote `{"a":2}` where Python wrote `{"__proto__":1,"a":2}` — a caller's key silently lost (the J87-1F/J87-3F class). After: the copy is `Object.fromEntries` over the code-point-sorted keys (own data properties, which ts2py lowers as `_js_object_from_entries`), so both write the key. Pinned by `--suite eventlog`: `encode_record(0, memory_save, saved, proto_key)`, `bed: a detail holding a __proto__ key keeps it` and the per-side `LITERAL: a __proto__ detail key is written as a key, sorted like any other`; red against the old `eventlog.ts` (3 cases). `logsegment.ts` and `tokenledger.ts` copy no caller key by key (`tokenledger` copies only its four fixed token classes). |
| `LogSegment` — the permission bits of a folded log, a `.gz` segment and a `write_over` target (J88-1 #30; J88-1F, #316 G2) | **WAS a difference — fixed in Python; now agreeing, so no ruling.** Before: `write_over`, `_replace` and `_mark` called `os.open(..., O_CREAT\|O_EXCL\|O_WRONLY)` with `os.open`'s default mode 0o777, so under umask 022 each rewritten file was 0o755 on Python where Node's `fs.openSync(tmp, 'wx')` (mode 0o666) left 0o644; an appended-only log was 0o644 on both. After: the three pass `_FILE_MODE = 0o666`, so every file is `0o666 & ~umask` on both. Pinned by `--suite storage-log`: the ops of `J88-1 the permission bits of a rewritten log, a segment and a write_over target` compared side to side and `LITERAL: J88-1F every file, appended or rewritten, is 0o666 & ~umask` per side; red against the old `logsegment.py` (4 cases). `storage/lock.py`'s lock file kept `os.open`'s default mode until J90-1F (#316 G4 prep), which opens it 0o666 too: `--suite storage-lock` compares the held lock's bits and pins `[true, '0o644']` per side under umask 022, red against the old `lock.py`. |
| G2 as Node: timestamps outside the ISO range (J88-1 #1–4; J88-1F, #316 G2) | **CLOSED BY G2 (J88-2): Python is generated from the TypeScript and answers Node's; the suite case is an ordinary agreeing case with a per-side literal.** Was RULED AS NODE until J88-2. `format_timestamp` over a millisecond count outside years 1–9999 or a negative fractional count. Python before: `datetime` + `timedelta` raise `OverflowError` for year 10000 (`253402300800000`), year 0 (`-62135596800001`) and the last `Date` (`8.64e15`), and round `-1.5` toward −∞ (`1969-12-31T23:59:59.998Z`). Node (and Python after): `new Date(ms).toISOString()`: `+010000-01-01T00:00:00.000Z`, `0000-12-31T23:59:59.999Z`, `+275760-09-13T00:00:00.000Z`, and truncation toward zero (`…59.999Z`). Why Node: the generated module IS `eventlog.ts`, and a clock outside those years is not one a host reports; no earlier ruling covers it. Cases: `eventlog`'s four `ruling: G2 as Node — format_timestamp(<ms>)` and `LITERAL: G2 ruled as Node — node's format_timestamp outside the ISO range`. **J88-2 makes it agree**: Python is then compiled from the TypeScript and inherits Node's answer, the `ruling:` case goes STALE by design and J88-2 turns it into an ordinary case and closes this row. |
| G2 as Node: record numbers and key order (J88-1 #6–9, #11, #12; J88-1F, #316 G2) | **CLOSED BY G2 (J88-2): Python is generated from the TypeScript and answers Node's; the suite case is an ordinary agreeing case with a per-side literal.** Was RULED AS NODE until J88-2. `encode_record` over a `detail` the event log's own callers never build (they write a closed set of tokens, ints and bools; see the J69-4 row above). Python before (`json.dumps`): integer-like keys in code-point order `{"10":1,"9":2,"a":3}`, `1.0`, `1e-07`, the bare word `NaN`, `18446744073709551616`, `-0.0`. Node (and Python after, `JSON.stringify`): `{"9":2,"10":1,"a":3}` (a JS object moves integer-like keys first after the sort), `1`, `1e-7`, `null`, `18446744073709552000`, `0`. `NaN` is a refusal on BOTH sides at `record()` (a lost record), compared unruled by `bed: a non-finite detail value is refused on both sides as a lost record`. Cases: six `ruling: G2 as Node — encode_record detail <name>` and `LITERAL: G2 ruled as Node — node's encode_record over the ruled details`. **For J88-2, not changed here:** generating `logsegment.ts` moves `LogSegment.append`'s caller-object spelling to `JSON.stringify` too, so the J69-4 row's `ruling: a caller's float and integer-like key are spelled by each serialiser` and its `LITERAL: the reference spells the caller numbers` go red there and that row needs closing in the same unit. **J88-2 makes it agree**: Python is then compiled from the TypeScript and inherits Node's answer, the `ruling:` case goes STALE by design and J88-2 turns it into an ordinary case and closes this row. |
| G2 as Node: lone surrogates (J88-1 #10, #19, #24; J88-1F, #316 G2) | **CLOSED BY G2 (J88-2): Python is generated from the TypeScript and answers Node's; the suite case is an ordinary agreeing case with a per-side literal.** Was RULED AS NODE until J88-2. A lone UTF-16 surrogate in a value. Python before: `encode_record` and `record()` raise `UnicodeEncodeError` (the payload is encoded before the `OSError` guard, so `record()` writes nothing and the exception escapes); `tokenledger.as_json` (`json.dumps(ensure_ascii=False)`) holds the lone surrogate RAW in a `str` no UTF-8 encoder accepts. Node (and Python after): the well-formed `JSON.stringify` escapes it as the six characters `\ud800`, so the line is written and the document is valid UTF-8. Why Node: it is the only answer that leaves a valid file and a valid reply. Cases: `eventlog`'s `ruling: G2 as Node — encode_record detail lone_surrogate` and `ruling: G2 as Node — bed: a detail holding a lone surrogate`, `tokenledger`'s `ruling: G2 as Node — read: a lone surrogate in a session id and a cwd` with its unruled companion `J88-1 read: a lone surrogate session id — both count one request in one session`, and Node's bytes pinned in the two `LITERAL: G2 ruled as Node — …` cases. **J88-2 makes it agree**: Python is then compiled from the TypeScript and inherits Node's answer, the `ruling:` case goes STALE by design and J88-2 turns it into an ordinary case and closes this row. |
| G2 as Node: the switch spelling (J88-1 #13–17; J88-1F, #316 G2) | **CLOSED BY G2 (J88-2): Python is generated from the TypeScript and answers Node's; the suite case is an ordinary agreeing case with a per-side literal.** Was RULED AS NODE until J88-2. `BANTAMKIT_EVENT_LOG`'s value is trimmed before it is read as OFF/ON or a path. Python before: `str.strip`, which strips U+0085 and U+001C–U+001F but not U+FEFF; and a literal path answered as `Path(raw)` (`./events.jsonl` → `events.jsonl`, `a//b.jsonl` → `a/b.jsonl`). Node (and Python after): `String.prototype.trim`, the reverse set (`\ufeffon` is ON; `on\u0085` and `\u001con` are literal paths), and the path as spelled (the same file either way). Cases: five `ruling: G2 as Node — resolve_path(<raw>)` and `LITERAL: G2 ruled as Node — node's resolve_path over the ruled spellings`. **J88-2 makes it agree**: Python is then compiled from the TypeScript and inherits Node's answer, the `ruling:` case goes STALE by design and J88-2 turns it into an ordinary case and closes this row. |
| G2 as Node: a literal path ending in `/` (J88-1 #18; J88-1F, #316 G2) | **CLOSED BY G2 (J88-2): Python is generated from the TypeScript and answers Node's; the suite case is an ordinary agreeing case with a per-side literal.** Was RULED AS NODE until J88-2. `BANTAMKIT_EVENT_LOG=<dir>/`. Python before: `Path('<dir>/')` drops the slash, so the record lands in a FILE named `<dir>`. Node (and Python after): the open of `<dir>/` fails, the record is lost and `write_failed` is true, nothing created — the documented answer for a literal path that cannot be written. Cases: `eventlog`'s `ruling: G2 as Node — bed: a literal path ending in / (BANTAMKIT_EVENT_LOG=<dir>/)`, its unruled companion `bed: a literal path ending in / — both stay enabled and neither raises`, and Node's `{write_failed: true, names: []}` in `LITERAL: G2 ruled as Node — node's beds: …`. **J88-2 makes it agree**: Python is then compiled from the TypeScript and inherits Node's answer, the `ruling:` case goes STALE by design and J88-2 turns it into an ordinary case and closes this row. |
| G2 as Node: CR and CRLF line ends in a transcript (J88-1 #21, #22; J88-1F, #316 G2) | **CLOSED BY G2 (J88-2): Python is generated from the TypeScript and answers Node's; the suite case is an ordinary agreeing case with a per-side literal.** Was RULED AS NODE until J88-2. Python before: `tokenledger` reads with `read_text()`, universal-newline text mode, so a CRLF file is 2 lines and a lone CR between two records is a line break (2 requests). Node (and Python after): split on `\n` alone, so the blank `\r` of a CRLF file is one `unparsed-line` (3 lines, still 2 requests, since a trailing `\r` is JSON whitespace) and a lone CR leaves one unparsed line (0 requests). Why Node: the host writes LF, and `LogSegment` already splits on `\n` alone on both sides; no earlier row rules this reader's newlines (#150 is the leading-BOM ruling, unaffected). Cases: two `ruling: G2 as Node — read: …`, the unruled `J88-1 read: CRLF line endings — both count the two requests`, and Node's counts in `LITERAL: G2 ruled as Node — node's counts over the ruled inputs`. **J88-2 makes it agree**: Python is then compiled from the TypeScript and inherits Node's answer, the `ruling:` case goes STALE by design and J88-2 turns it into an ordinary case and closes this row. |
| G2 as Node: a line nested 100000 deep (J88-1 #23, #27; J88-1F, #316 G2) | **CLOSED BY G2 (J88-2): Python is generated from the TypeScript and answers Node's; the suite case is an ordinary agreeing case with a per-side literal.** Was RULED AS NODE until J88-2. Python before: `json.loads` raises `RecursionError`, which neither `tokenledger.read` nor `LogSegment._load` catches, so `token_ledger` fails past its handler (which catches `TokenLedgerError`, `PriceTableError`, `OSError`) and `LogSegment.read`/`fold` raise where the module promises not to. Node (and Python after): `JSON.parse` reads the array, so `tokenledger` counts one `not-an-object` and `LogSegment` skips it in `read` (`skipped` 1) and drops it in `fold`. **J88-2's `JSON.parse` lowering must parse this depth without recursing**, or the generated Python still raises and this row cannot close. Cases: `tokenledger`'s `ruling: G2 as Node — read: a line nested 100000 deep`, `storage-log`'s `ruling: G2 as Node — J88-1 a line nested 100000 deep — every op`, and Node's answers in both suites' `LITERAL: G2 ruled as Node — …`. **J88-2 makes it agree**: Python is then compiled from the TypeScript and inherits Node's answer, the `ruling:` case goes STALE by design and J88-2 turns it into an ordinary case and closes this row. |
| `shiftwork` — a checkpoint nested 20,000 deep (J93-1 group 10; J93-2, #316 G5) | **CLOSED by #316 J103-A3 (F11): both runtimes refuse a checkpoint nested more than 512 levels (`PARSE_JSON_DEPTH`) before parsing it, in one sentence, `checkpoint is nested too deeply (more than 512 levels), so this refuses to read it`, on every CPython and Node; `ruled/checkpoint-nested-20000-deep` is now the agreeing `settled/checkpoint-nested-{20000-deep,513-deep-lists,513-deep-objects,512-deep-lists,512-deep-objects}` with pins (`lib/shiftwork_j93.mjs`); see *One fixed JSON depth*. The record below is the ruling as it stood.** RULED: both runtimes raise, each its own class. **Amended by J93-RF (owner ruling 2026-11-29 on J93-R F3): each side answers in its own way, and on CPython 3.14 and later Python reads the file and the schema refuses it.** 3.14's `json.loads` reads the 20,000 levels, so `status` answers `error: checkpoint invalid: JSON does not match schema at 'root': [[[…]]] is not of type 'object'`; on 3.13 and earlier it raises `RecursionError`; Node raises `RangeError` on every version. The Python pin is keyed on the `[major, minor]` the reference interpreter reports (`shiftwork_ref.py`'s `j93` op; `perInterpreter` in `lib/shiftwork_j93.mjs`, keys `<=3.13` and `>=3.14`), and `--suite shiftwork` was run on 3.11, 3.12, 3.13 and 3.14. What follows is the J93-2 record as ruled on 2026-11-24. `status`, `shiftwork_plan`, `clock_in` and `clock_out` read the checkpoint with `json.loads` on the reference and `parseJson` (its port) on Node, and neither is bounded below the host. Past its limit CPython raises `RecursionError` out of the decoder and Node raises `RangeError` (`Maximum call stack size exceeded`) out of its recursive descent, whose limit moves with V8's tiering. J93-1 measured the band between the limits (macOS arm64): on CPython 3.12 the reference answers `checkpoint invalid` from about 2,000 to about 5,000 levels where Node raises, and on 3.11 it raises from about 990 levels where Node still answers up to about 2,000. The owner's ruling of 2026-11-24: host- and version-dependent, not chased; at 20,000 levels both answer by raising, neither writes. Ruled in `--suite shiftwork` (`lib/shiftwork_j93.mjs`) as `ruling: ruled/checkpoint-nested-20000-deep/0:status` at 20,000 levels, where every supported CPython and Node raise; each side's class is pinned as a literal (`RAISE RecursionError` / `RAISE RangeError`), so either side starting to answer turns it red. The sidecar row above is the precedent for bounding a read below the host (512); that was not asked for here. |
| `shiftwork` — a path through `..`, and the path a draft's OS error names (J93-4 D1–D3; J93-4R, #316 G5) | **RULED by the owner on 2026-11-28 under one principle, RESOLVE PATHS THE WAY THE OS DOES; now agreeing, so no ruling case.** J93-4 found three answers the hand-written Python and the port gave differently and kept them per side behind `runtime-ts/src/shiftworkhost.ts` (NOT-a-port adapter rows); J93-4R deleted that seam and generated one implementation. **D1, Node as Python:** a follow-up `brief_path` is joined as `pathlib` joins it (`pyJoin`) and `..` is never folded as text, so `briefs/nosuch/../F1.md` with no `briefs/nosuch` is refused `follow-up F1 names brief briefs/nosuch/../F1.md, which is not a file` (Node folded it with `path.join` and found `briefs/F1.md`). **D2, Python as Node:** the repo root of a checkpoint path is found by resolving the path FIRST (`path.resolve`) and then walking up to the nearest ancestor holding `.git`; `<dir>/sub/../checkpoint.json` has root `<dir>`, so its relay probe never runs in `<dir>/sub` and a follow-up brief is never looked for under it (Python walked from `Path.absolute()`, which keeps `..`, and reached `<dir>/sub`). **D3, Python as Node:** a draft's write-side refusal names the path as the caller gave it, `'<dir>/file//job.json'`, `'<dir>/file/./b/a.md'` (Python named `pathlib`'s spelling, `file/job.json`, `file/b/a.md`); a message-only change. Pinned `ruled-j93-4/*` in `--suite shiftwork` and `--suite shiftwork-draft`, agreeing, with a literal per side (the D1 sentence; D2's `brief` with `probe-ran` in `<dir>` and not in `sub/`, and the follow-up refused under the resolved root; D3's path text), each red under a mutation that restores the old answer on the side the ruling changed. **Trailing separator, ruled the same day (J93-4S), the same principle:** a follow-up `brief_path` ending in a separator (`briefs/F1.md/`, `briefs/F1.md//`) is refused `which is not a file` on both sides, the OS asked about the path as given (`pyStatIsFile`: `os.stat` of the string, no `Path` that drops the separator); Python had found it a file (`pathlib` drops the separator), Node had refused it (ENOTDIR). Pinned `ruled-j93-4/follow-up-brief-with-a-trailing-separator`, `…-with-two-trailing-separators` and `…-naming-a-directory-with-a-trailing-separator`, each with the refusal as a literal per side. |
| G2 as Node: a ledger root past NAME_MAX (J88-1 #25; J88-1F, #316 G2) | **CLOSED BY G2 (J88-2): both now refuse with the `TokenLedgerError` sentence; the refusal-bit companion stays.** Was RULED AS NODE until J88-2 — a refusal on both sides, with different words. Python before: `Path.exists()` raises `OSError(ENAMETOOLONG)` out of `read`. Node (and Python after): `existsSync` answers false and `read` refuses with the `TokenLedgerError` sentence `no such directory: <root>`, which the MCP handler already answers. Cases: `ruling: G2 as Node — read: a root whose name is longer than NAME_MAX`; the refusal bit compared unruled by `J88-1 read: a root longer than NAME_MAX — both refuse`; Node's `{refuses: 'TokenLedgerError'}` in `LITERAL: G2 ruled as Node — node's counts over the ruled inputs`. **J88-2 makes it agree**: Python is then compiled from the TypeScript and inherits Node's answer, the `ruling:` case goes STALE by design and J88-2 turns it into an ordinary case and closes this row. |
| G2 as Node: a transcript subdirectory that lists but does not search (J88-1 #26; J88-1F, #316 G2) | **CLOSED BY G2 (J88-2): Python is generated from the TypeScript and answers Node's; the suite case is an ordinary agreeing case with a per-side literal.** Was RULED AS NODE until J88-2. A directory under `root` with read but no execute permission. Python before: `Path.is_dir()` raises `PermissionError(EACCES)` out of `_walk`, so `read` raises. Node (and Python after): `statSync`'s throw is caught, the child is taken for a file, and its read fails as one `undecodable-file` omission — the ledger's rule that nothing about the tree's content refuses (`docs/ledger.md`). The two refusal bits DIFFER (one side raises), so no side-to-side bit can be green; Node's answer is pinned per side instead. Built only off Windows and not as root. Cases: `ruling: G2 as Node — read: a subdirectory that can be listed but not searched` and `LITERAL: G2 ruled as Node — node's counts over the ruled inputs`. **J88-2 makes it agree**: Python is then compiled from the TypeScript and inherits Node's answer, the `ruling:` case goes STALE by design and J88-2 turns it into an ordinary case and closes this row. |
| G2 as Node: fold timestamp order (J88-1 #28; J88-1F, #316 G2) | **CLOSED BY G2 (J88-2): Python is generated from the TypeScript and answers Node's; the suite case is an ordinary agreeing case with a per-side literal.** Was RULED AS NODE until J88-2. `LogSegment.fold` keeps a row older than `older_than` by comparing `ts` strings. Python before: `_is_old` is `str <`, code-point order. Node (and Python after): `isOld` is JS `<`, UTF-16 code-unit order. They part only when one `ts` holds a character above U+FFFF and the other one in U+E000–U+FFFF: folding at U+1F600 reduces 2 lines on Python (U+FFFF and `a`) and 1 on Node (`a`). Every `ts` bantamkit writes is an ASCII ISO stamp. No earlier row rules this order (`tokenledger`'s code-point stamp order, `docs/ledger.md`, is another module and is unaffected). Cases: `storage-log`'s `ruling: G2 as Node — J88-1 fold compares ts by code point or by UTF-16 unit — every op`, its three unruled appends, and Node's bytes in `LITERAL: G2 ruled as Node — node's ops over the ruled scenarios`. **J88-2 makes it agree**: Python is then compiled from the TypeScript and inherits Node's answer, the `ruling:` case goes STALE by design and J88-2 turns it into an ordinary case and closes this row. |
| G2 as Node: an integer past 2**53 in a folded row (J88-1 #29; J88-1F, #316 G2) | **CLOSED BY G2 (J88-2): Python is generated from the TypeScript and answers Node's; the suite case is an ordinary agreeing case with a per-side literal.** Was RULED AS NODE until J88-2. A row read off disk and re-serialised by `fold`. Python before: `18446744073709551616`, exact. Node (and Python after): a JS number, `18446744073709552000` (the J87-1F rule: a figure is a double). Not the J69-4 caller-float class: the integer was read off disk, not handed in by a caller. Cases: `storage-log`'s `ruling: G2 as Node — J88-1 a folded row holding an integer past 2**53 — every op`, its unruled ops, and Node's bytes in `LITERAL: G2 ruled as Node — node's ops over the ruled scenarios`. **J88-2 makes it agree**: Python is then compiled from the TypeScript and inherits Node's answer, the `ruling:` case goes STALE by design and J88-2 turns it into an ordinary case and closes this row. |
| G2 target-specific I/O: a Python `str` path holding U+DC80..U+DCFF (J88-RF F4b, #316 G2) | **the Python side hands a path to the OS as Python's own `os` functions encode it; ruled (J88-RR R1): `--suite eventlog` `ruling: bed: a surrogateescape code point in the directory (U+DCFF)` pins the difference on POSIX, and its companion `... — both stay enabled and neither raises` compares what both still agree on. On macOS APFS refuses the byte, so the Python record is lost (write_failed true) where Node writes a U+FFFD directory.** A POSIX Python caller meets these code points in a path as the surrogateescape stand-ins for the undecodable bytes of a real name (`os.getcwd`, `os.listdir`, `os.fsdecode`): `/x/\udcff` IS the directory `b"/x/\xff"`. The generated log segment and event log reach the OS through `_ts2py_adapters._node_path`, which keeps every code point `os.fsencode` accepts and turns only the rest (a lone surrogate no encoding takes: U+D800..U+DC7F, U+DD00..U+DFFF on POSIX) into the U+FFFD Node's UTF-8 encoding writes. So the log, its `.lock` (the `exclusive` adapter maps its target the same way since J88-RF F4a) and the hand-written store all land in the one real directory, as on main; at `eb929048` the data went to a new U+FFFD directory while the lock stayed in the real one. Node has no such string from its own fs (its names decode to U+FFFD), so a Node caller handing `\udcff` writes a `\ufffd` name where a Python caller writes the byte `0xff`. Windows has no surrogateescape names (`os.fsencode` there takes every lone surrogate, UTF-16 `surrogatepass`), so on Windows `_os_char` maps every lone surrogate to Node's U+FFFD and the two sides agree; measured on POSIX only (no Windows run). Pinned by `test_storage_log.py::test_a_surrogateescape_directory_holds_the_log_and_its_lock` (Linux; APFS refuses the name and the test skips) and, for the lone surrogates both sides map to U+FFFD, `--suite eventlog`'s two `a lone surrogate in the ... is written under U+FFFD` beds. **Applied by J89-1F (#316 G3) to two more surfaces, the same policy and not a second one:** a STORE ROOT holding U+DC80 (Python hands the OS byte 0x80 — APFS refuses it, `MemoryValidationError`, ext4 creates it — where Node saves into `s\ufffdx`; `--suite store` `ruling: G2 target-specific — a store root holding U+DC80 (a surrogateescape byte)`, with the unruled companion `… — a store answer, and only the directory each side names` and Node's answer as a per-side literal), and `storeId` of such a path (Python hashes the real byte, `usage.os_realpath` + `surrogateescape`; Node hashes U+FFFD; `--suite recall-usage` `ruling: storeId — a surrogateescape code point (U+DC80) …` with the companion `… both answer, neither raises`). On POSIX Python's `storeId` of `s\ud800x` and `s\udc80x` now differ (two directories, two ledgers; both raised before) — `LITERAL: J89-1F python storeId of U+D800 and U+DC80 — both answer and differ`. |
| G2 adapters: two hand-crafted `.gz` segments (J88-RF F5, #316 G2) | **pre-existing, and neither runtime writes such a file; documented, not changed.** `gunzipSync` and the `gunzip_sync` adapter (`gzip.decompress` with Node's refusals) agree on the nine shapes `RULES.md` lists, but not on two: a member followed by zero bytes and then a non-zero byte (`m + b"\0\x01"`) is read by Node as that one member (Node's gunzip ends the input at a zero byte after a member) and refused by Python (`skipped` 1: `gzip.decompress` skips the zero padding and refuses the byte after it as a header), and a member, a zero byte, a second member (`m + b"\0" + m`) is ONE member to Node and both to Python. The hand-written module at main used `gzip.decompress` too, so this is not a G2 change. Rotation writes one `gzip` member and nothing after it on both sides. Measured by the J88-R reviewer's `gz.py` over 13 shapes, 11 equal. |
| `factfile` — a `__proto__` key in a fact's frontmatter, top-level or nested (J87-R F1, J89-1 D1; J89-1F, #316 G3) | **WAS a difference — fixed in Node; now agreeing, so no ruling.** Before: `parseFrontmatter` assigned `meta[key] = value` and `scanNestedMapping` built its mapping the same way, so on Node a top-level `__proto__: polluted` was a [[Set]] of the prototype (a string is ignored, the key vanished) and a nested `  __proto__: inner` vanished too; CPython's dict keeps both as keys. A save that UPDATES the fact writes `Fact.extra` back, so Node dropped both lines from a hand-edited file — data loss. After: both mappings (and `wellFormedMeta`'s rebuild) are made by `Object.fromEntries` over the entries in file order (own data properties; a repeated key keeps its first place and last value, as assignment did), which ts2py lowers as `_js_object_from_entries`, so the generated Python (`_generated/factfile.py`, regenerated) answers as before. Pinned by `--suite store`: `J89-1F a save over a fact with __proto__ keys — the tree` and the per-side `LITERAL: J89-1F <side>'s updated fact keeps the top-level and the nested __proto__ lines`; red at 64a69df8 (the J89-1 case was ruled-different there). |
| `candidates_done` and dream's `absolutise` — a word next to U+0345 COMBINING GREEK YPOGEGRAMMENI (J89-1 D2; J89-1F, #316 G3) | **WAS a difference — fixed in Node; now agreeing, so no ruling.** Before: Node spelled CPython's `\b` as `(?<![\p{L}\p{N}_])` / `(?![\p{L}\p{N}_])` in regexes compiled with `iu`; under `i` a class matches every code point whose simple case fold is in it, and U+0345 folds to iota, so `doneͅ` and `yesterdayͅ` had no boundary on Node (no done-word, no annotation) where CPython's `\w` (never case-folded; U+0345 is Mn) keeps it. After: both patterns (`store.ts` `DONE_WORD_RE`, `dream.ts` `RELATIVE` and `UNRESOLVED`) are compiled with `u` and WITHOUT `i`; the word class is `pysem.PY_WORD_CLASS` and the words are spelled by `pysem.pyCaseless`, which reproduces exactly what `iu` matched for each letter (swept: U+212A for `k`, U+017F for `s`). Swept over 0..0x10FFFF against CPython 3.12 (UCD 15.0): the class disagrees with `\w` on no code point CPython assigns (it did on one, U+0345); the 9,661 left are code points UCD 15.0 leaves unassigned and Node's ICU assigns. **Found while sweeping, then FIXED IN NODE by J89-2 (the orchestrator's ruling: Python is the reference for its own regex semantics):** CPython's `re.IGNORECASE` also matches U+0130 and U+0131 for `i` (JS `iu` does not), so `shıpped` was a done-word to Python only; `pysem.pyCaseless` now spells `i` as `[iIİı]` (swept: every code point 0..0x10FFFF for all 26 letters against CPython 3.12, no other letter has a partner JS's `iu` lacks). Pinned by `--suite store` `J89-2 candidates_done: "shipped" spelled with U+0131 / U+0130` and their node literals, and `--suite dream` `J89-2 absolutise: …` (`rıght now`, `next tİme`); red at b3e570be. **It exposed one more difference, pinned UNRULED (J89-2):** `tonight` spelled with U+0131 or U+0130 is now matched by both, and the reference then raises `KeyError` from its day table (`'tonıght'` is not a key), where node reports the term unresolved (`--suite dream` `ruling: UNRULED DIVERGENCE absolutise: \`tonight\` spelled with U+0131 (dotless i)` and two per-side literals); python raised there before J89-2 as well. **RULED on J89-5 (node is right) and FIXED BY GENERATION in J89-5c:** the generated dream runs dream.ts's lookup, so python reports the term unresolved too; the case is an agreeing `J89-5c absolutise: …` case with per-side literals, joined by U+0130 and by `yeſterday` (U+017F, the same lookup, never pinned before). Pinned by `--suite store` (`J89-1F candidates_done: "done" followed by U+0345`, its node literal, and `J89-1F the word class over every code point CPython assigns`) and `--suite dream` (three `J89-1F absolutise: …` and six per-side `LITERAL: J89-1F <side> finds the term …`); U+0345 is back in `g3pure.mjs`'s fuzz alphabet. |
| a fact write cut short (EFBIG, ENOSPC) — the sentence raised (J89-1; J89-1F, #316 G3) | **WAS a difference — fixed in Node; now agreeing, so no ruling.** Before: Node wrote the temp with one `writeFileSync`, and `asPyOSError` over its error kept libuv's text (EFBIG was not in the strerror table) and the temp's path: `[Errno 27] EFBIG: EFBIG: file too large, write: '<temp>'`. CPython's buffered `write` raises with no filename: `[Errno 27] File too large`. After: `pyfs.pyWriteTextAtomic` opens (`wx`), writes and closes as three steps, as CPython does; only the open's error names the temp, and EFBIG is in the table (`File too large`, the same on the UCRT). An `index.md` write cut short by ENOSPC said `[Errno 28] No space left on device: '<root>/index.md'` on Node and no filename on Python; it now says the latter on both (tmpfs probe below). Pinned by `--suite store` `J89-1F a fact write cut short by EFBIG — the sentence raised` and `LITERAL: J89-1F node raises a fact write cut short by EFBIG as CPython does`. |
| `index.md` and `save`'s budget rollback rewritten in place (J89-1 shared weakness; J89-1F, #316 G3) | **WAS the same weakness on both sides — fixed in both; agreeing before and after.** Before: `_rebuild_index` / `rebuildIndex` wrote `index.md` with `write_text` / `pyWriteText`, and `save`'s rollback after `MemoryBudgetExceeded` rewrote the fact the same way: truncate, then write. A write cut short left a PREFIX: measured at 64a69df8 under `ulimit -f 4`, `index.md` went from 3,800 bytes to the first 4,096 of the new index and the 6,000-byte fact the rollback was restoring to its first 4,096 bytes, on both sides. After: both go through a per-writer temp and a rename, exactly as the fact write does (`<path>.<pid>.<8 hex>.tmp`, `O_EXCL`, every byte written — Node loops over `writeSync`, G2's `writeAll` lesson; CPython's buffered writer loops itself — unlink on any failure): Python `store._write_text_atomic`, Node `pyfs.pyWriteTextAtomic`, and `_write_fact` / `writeFact` now call the same helper. A failed `index.md` write leaves the old file byte for byte; a failed rollback leaves the whole updated fact (never a prefix) and raises the write's `OSError`. Measured under ENOSPC too, in a 1 MiB tmpfs (Docker, CPython 3.13 and Node 22): at 64a69df8 `index.md` 3,800 -> 4,096 bytes on both; now unchanged on both, no temp left. Pinned by `--suite store`: `J89-1F a save whose index.md write is cut short — answer and tree`, `J89-1F a budget rollback whose fact write is cut short — answer and tree`, and four per-side `LITERAL: J89-1F <side>: …`. **Residual, not measured:** on Windows a rename onto a file another process holds open without `FILE_SHARE_DELETE` fails, so `index.md` now shares the fact write's exposure there (no Windows run). |
| `storeId`, `skills._same`, `component._same_directory` — a dangling symlink, and a path below one (J89-1; J89-1F, #316 G3) | **WAS a difference — fixed in Node; now agreeing, so no ruling.** Before: Node resolved with `fs.realpathSync.native` and, on a throw, the parent resolved plus the name (`usage.ts`, `skills.ts`), or a lexical `path.resolve` (`component.ts`); the native call is strict, so a dangling symlink kept the LINK's own name where `os.path.realpath` follows it to the target text: one store had two usage ledgers, and a project under a dangling link to the home was two skill roots on Node, one on Python. After: all three call `pyfs.pyRealpath`, the port of `os.path.realpath(strict=False)` written once (`posixpath._joinrealpath` + `abspath` on POSIX; the `ntpath` non-strict arm `pyResolve` already used on Windows, unmeasured there), meant to be the `realpathSync.native` adapter's contract when these modules are generated. It also keeps the caller's spelling of a case-folded macOS name, as CPython does, where `realpath(3)` answered the filesystem's. Pinned by `--suite recall-usage` (`J89-1F storeId — a dangling symlink`, `— a path below a dangling symlink`, and per-side literals against each side's own target id) and `--suite skill-layer` (`J89-1F skill_roots: a project under a dangling symlink to the home` and its per-side literals). |
| `storeId`, `skills._same`, `component._same_directory` — a lone surrogate outside U+DC80..U+DCFF (J89-1; J89-1F, #316 G3) | **WAS a difference — fixed in Python; now agreeing, so no ruling.** Before: `os.path.realpath` (or the `.encode("utf-8")` after it) raised `UnicodeEncodeError` for `s\ud800x`, out of `store_id` and out of `skill_roots`; Node answered, hashing and comparing the U+FFFD its fs writes. After: Python hands the path over through `usage.os_realpath`, which applies the G2 path policy (`_ts2py_adapters._os_char`: a code point `os.fsencode` cannot take is U+FFFD) before `os.path.realpath`, and hashes `encode("utf-8", "surrogateescape")`; so both hash U+FFFD. Pinned by `--suite recall-usage` `J89-1F storeId — a lone surrogate` and `--suite skill-layer` `J89-1F skill_roots: a home holding a lone U+D800`. The surrogateescape range is the target-specific row below. |
| ~~G3 as Node~~: a store root holding a lone surrogate outside U+DC80..U+DCFF (J89-1; J89-1F; **closed by J89-4b**, #316 G3 U2) | **WAS RULED AS NODE — now agreeing, so no ruling.** Before generation Python raised `UnicodeEncodeError` (`surrogates not allowed`) from the first `mkdir` and wrote nothing, where Node's fs wrote U+FFFD and saved at `<base>/s�x`. Since J89-4b the generated store reaches the OS through the `pyfs` adapters, which take the G2 path policy (`_store_path` in `tools/ts2py-bantamkit/adapters.py`: a lone surrogate CPython cannot encode is U+FFFD), and the hot index adapter hands the hand-written index the same path, so both save at `s�x` and recall it (`saved`, recall 1). The `ruling:` case went STALE as designed (`--suite store`, 2 stale, 0 other failures) and is now `J89-4b a store root holding a lone U+D800 — both answer as node (was ruled G3 as Node)` with `LITERAL: J89-4b python's / node's answer for a store root holding a lone U+D800`. |
| ~~G3 as Node~~: a store root holding a NUL (J89-1; J89-1F; **closed by J89-4b**, #316 G3 U2) | **WAS RULED AS NODE — now agreeing, so no ruling.** Before generation Python raised `ValueError: mkdir: embedded null character in path`; Node answered `MemoryValidationError: memory store could not be created: <root>; the directory is not there and this filesystem would not make it, so nothing was written`; both wrote nothing. Since J89-4b a `pyfs` adapter handed a NUL raises the `OSError` `asPyOSError` makes of Node's `ERR_INVALID_ARG_VALUE` (errno 0; `g3_store.rs` `j89_4b_store_os_seam_answers_like_node` pins its text to Node's), so the generated `ensureDirs` answers the store's own sentence on both sides. Cases: `J89-4b a store root holding a NUL — both answer as node (was ruled G3 as Node)` (the whole answer and the directory listing, which replaces the old refusal-bit companion) and a `LITERAL: J89-4b <side>'s answer …` per side. |
| a hand-edited `!!set` value in a fact file (J100-1, #334) | **RULED 2026-12-11 (owner, PLAN.md Q4: Node's answer, refuse the file by the `!` indicator on both runtimes; it replaced R6, "as 0.40"). LANDED in J103-B5: Python moved, Node did not. Both runtimes now answer `malformed fact file <name>: "!" starts a tag — YAML this codec does not implement, so it is refused rather than read as plain text: "!!set {a}"` for every field: recall and `index_text` raise it, a save lands and names the file in `skipped`, the hot index skips the native fact by file, and the SessionStart mirror skips it as `frontmatter`; the file is left as it was. The `links` `TypeError` regression below is CLOSED. J103-B1's named hold (`factcodec.set_hold` / `_set_hold_load`, the mirror's `parse_frontmatter_codec` rebinding and its `[[rebound]]` row) is deleted, so no fact file is read with PyYAML any more (true since J103-BX: J103-BR m2 found `divergence.parse_fact` still splitting with `str.split` and reading with `safe_load`; it now reads through `split_fact_text` and `load_frontmatter`). Pinned in `tools/conformance/suites/store.mjs` as ordinary enforced cases: `J103-B5 a hand-edited !!set <field>: both runtimes refuse the file — the answers` (side to side) and `J103-B5 a hand-edited !!set <field>: <side> refuses it by the ! indicator — …` (each side against the refusal), for description, links, keywords and an extra key; `test_factcodec.py::test_a_set_value_is_refused_by_the_tag_indicator`. Red proof (the new suite in a scratch rsync mirror of b567317b): 8 failures, the four side-to-side cases and the four python literals; the `links` one shows python `TypeError: 'set' object is not iterable`. Migration row 200. WAS:** UNRULED, pinned as it stands; nobody has chosen a side. An existing difference for `description`, `keywords` and an extra key; for `links`, a Python REGRESSION since #316 G3 (below), awaiting the owner.** `!!set` is a core-schema tag, like the ruled `!!str 5` (*the YAML scanner cases* above): Node's codec refuses the file by the `!` indicator, `malformed fact file <name>: "!" starts a tag — YAML this codec does not implement, so it is refused rather than read as plain text: "!!set {a}"`, so recall and `index_text` raise that sentence and a save lands with the file named in `skipped` (#120's owner ruling). Python reads it through PyYAML, which CONSTRUCTS a Python `set`, a value #120's eight shapes never produce, and the store then answers by field: a `description` is read and printed as `str()` of the set (`{'a'}`) in recall and in the index line; an extra key is read; `keywords` is refused by the store's own check (`fact '<name>' in <name>.md: keywords must be a list of strings`, recall and `index_text` raise it, a save skips the file and names it); and `links` raises `TypeError: 'set' object is not iterable` out of recall, `index_text` AND save, so a save does not land, which is the one answer here that goes against #120's "one unreadable file costs that file, not the save". **That `links` answer MOVED at #316 G3 (85c59588, the generated store) and is a regression against #120, not an existing difference** (J100-R bisected it; J100-X re-measured, CPython 3.12.13, each tree's `runtime-py/src` alone on `sys.path`): on v0.39.0, v0.40.0, v0.40.1 and 21702e93 (G3's parent) Python reads such a file, so recall answers the fact, `index_text` lists it and a save lands; on 85c59588, 2ea1bd8e and ae06d495 all three raise the `TypeError` and the save does not land. The other three fields answer the same on every one of those trees. Not fixed here: the owner rules first, and the pins below hold today's answer until then. Neither side rewrites the file. Measured 2026-12-11 on 2ea1bd8e (CPython 3.12.13, Node 26.13). Pinned in `tools/conformance/suites/store.mjs`: `ruling: J100-1 a hand-edited !!set <field> — the answers` (UNRULED DIVERGENCE) for description, links, keywords and an extra key, each with a per-side literal `J100-1 a hand-edited !!set <field>: PINNED PER SIDE — <side>'s recall, stamped recall, save, index text and the file after`; a one-member set, because `str()` of a larger one prints in hash order. Teeth, on a scratch copy: Node reading the tag reddened the four node literals and two of the rulings (STALE RULING); Python reading a set as a sorted list reddened three python literals. |

**#200 (job70, the touch graph) adds no row to the table above.** Every touch surface is
compared by `touch-log`, `touch-refs`, `touch-turn`, `touch-graph`, `touch-context`, `touch-bound`,
`touch-summary`, `wire`'s `memory-recall-file` session and `storage-index`'s v5 rows, with no
`ruling:` case among them. `use_names` matching a body line spelled like a recall header is
SHARED behaviour, pinned on both sides (`touch-log`, `use names … #06`), not a divergence.
Not compared, because no Windows run exists: whether the two runtimes' realpaths, and so the
touch log's `<repo-id>`, agree on a Windows drive letter (`docs/touch.md`, *What was not done*).

### A tool crash answers `Error executing tool <name>: <exc>` in both runtimes (#274, ruled 2026-11-05)

**Policy, not a divergence: the two runtimes answer alike, so this adds no row to the table above.** A handler that raises answers `isError: true` with the text `Error executing tool <name>: <exc>` on the reference and on the port. The user ruled option (b) of #274 on 2026-11-05: the #268 override stays, and the SDK's bare-envelope policy is declined.

- **Where it lives.** Python: `_Tool.run` in `runtime-py/src/bantamkit/mcpserver.py` (added by #268, PR #273, 9f02ff9) catches the SDK's `UnexpectedToolError` and re-raises `ToolError(f"Error executing tool {name}: {cause}")`. Node: the `Error executing tool ${name}: ${message}` envelope in `runtime-ts/src/mcp/server.ts`, which the Node SDK gives every exception.
- **What `mcp` 2.1+ does instead.** It hides a crash from the client: any exception that is not `ToolError`, `ResourceError` or `MCPError` becomes `UnexpectedToolError("Error executing tool <name>")` with no suffix, and the traceback goes to the server log. That was considered and declined on 2026-11-05.
- **Why.** (1) Both runtimes answer alike, and the suffixed text is what 0.37.2 sent, so no client sees a change. (2) Adopting the SDK policy needs a deliberate-versus-crash split: every Python handler that refuses with `ValueError`/`KeyError` (`memory_recall needs a query or a file.`, the #133 `unknown argument '<key>'; known: …` sentence) would have to be converted to `ToolError` so its text still reaches the client, and the port would need the same split, which the Node SDK does not make for us. (3) The conformance cases below would change on both sides in one job.
- **The trade-off, stated plainly.** The suffix can leak an exception message to the client (for a `KeyError` it is the key, `'id'`). The server's own log already carries the traceback, and `eventlog` records the exception type and no argument value (`test_a_raising_handler_names_the_type_and_leaks_no_argument_value` in `runtime-py/tests/test_eventlog.py`), so the client-visible suffix is the only extra exposure.
- **What pins it.** `node tools/conformance/run.mjs --suite workplan`: `tool/no-id` (a node without `id` answers `Error executing tool work_plan: 'id'`, compared as the whole frame). `--suite wire`: the per-tool `unknown argument '<key>'` refusal cases, the lone-surrogate refusals for `memory_recall` and `memory_save`, and `#200 memory_recall file: PINNED PER SIDE …` (the neither-argument refusal `Error executing tool memory_recall: memory_recall needs a query or a file.`). `--suite mcpreport` pins the `validate_json` envelope. `mcpreport.py`/`mcpreport.ts` parse the prefix with `^Error executing tool ([a-z0-9_]{1,64}):`, so dropping the colon would also change the report.
- **Reversing it** means ruling again, then doing (a) of #274 in both runtimes at once, with cases for both the bare crash and the suffixed refusal.

## Gaps the differential cannot see, named rather than hidden

A row here is **not** a permitted difference. It is a property the two runtimes are
supposed to share where `node tools/conformance/run.mjs --all` is structurally unable to
compare them, so the only thing holding the property is a unit test on each side. Naming
the gap is the whole point: a green `--all` is not evidence about any of these.

**A zip member over 536,870,888 bytes (`ERR_STRING_TOO_LONG`).** V8 caps a string at
2**29 - 24 characters; `docread.ts` decodes a member into one string, so a `word/document.xml`
past that size raises `ERR_STRING_TOO_LONG` on the port where the reference — which holds
`bytes` and decodes in `expat`'s stream — reads it. The port raises HONESTLY (an `Error`, not
a silent cut), but no conformance case pins it: building a 512 MiB fixture per run is not a
cost the suite pays, so the divergence is REPORTED here, not matched, and `docs/roadmap-toolbox.md`
row 8 carries it as a follow-up (job43 G3, 2026-08-29). A green `--all` says nothing about it. It stays a gap and not a ruling because a ruling needs a fixture that shows the two sides differing, and the smallest such fixture is 536 MB; H3 (2026-08-29) re-checked and left it here. The same rule kept the 300,000-cell row (`Math.max` over the cell keys, fixed in H2) out of the suite: the smallest deflated xlsx that shows it measures 1,501,739 bytes, over the 1 MB fixture ceiling, so it is held by `runtime-ts/test/docread.test.mjs` alone.

**Which two type names a mixed-type name set puts in `sorted()`'s TypeError.** `dream`
pairs facts on `Fact.name`, and a hand-edited frontmatter can put an `int` in that field
(`store.pyText`, `store.pyHashKey`). The reference sorts `set(by_project) & set(by_profile)`,
whose iteration order is HASH-derived; `dream.ts` sorts the same names in fact-file order,
because a JS `Set` has no hash order to reproduce. Both runtimes then run the same CPython
`listsort` and both RAISE `TypeError` on the first incomparable pair — but WHICH pair the
binary search probes first can differ, and the sentence names the two types it probed. Where
the order exists at all (every name a `str`, which is every store `save` has ever written)
the two answers are identical, and the whole `dream` algorithm was compared over 24,908
generated cases with zero disagreements. No conformance case pins the mixed-type sentence and
no unit test on either side holds it: constructing the input needs a hand-written frontmatter
with a non-`str` `name` under a name that ALSO collides across two layers. Named here rather
than ruled, because a ruling needs a fixture that shows the two sides differing and nobody has
built one; J45-3, 2026-09-06.

**`detail.type` on a `raised` record.** The event log names an exception by the class
CPython's `OSError.__new__` picks off the errno — `NotADirectoryError` for `ENOTDIR`, not
the JavaScript constructor name `PyOSError`, and not the bare `OSError` — via
`osErrorClassName` in `runtime-ts/src/memory/pyfs.ts`, the single reader of
`OSERROR_SUBCLASS`. **No `wire` session drives a throwing handler**, and making one drive a
real `OSError` needs a `chmod 000` that is meaningless on Windows; a POSIX-only case would
make the matrix compare different case sets on different platforms, which is worse than an
absence you can read. So this is held by
`runtime-ts/test/eventlog.test.mjs`'s `an OSError is recorded under the class CPython picks
off the errno` — a real `readdir` on a plain file, so the mapping has to stay reachable
from `asPyOSError` — plus `an errno outside the table is OSError, which is CPython default
too` for the default branch, and by `test_eventlog.py`'s own `raised` nodes on the Python
side. The differential does not compare this field on any case that exists today.

**`BANTAMKIT_EVENT_LOG`'s whitespace, registered and NOT fixed.** `str.strip()` and
`String.prototype.trim()` do not strip the same set. Python strips the C0 separators
`\x1c`–`\x1f` and JavaScript does not; JavaScript strips U+FEFF and Python does not. So
`"\x1con\x1c"` enables the default log on Python and is taken as a literal *path* on Node,
and `"\uFEFFon"` (a real BOM, spelled as an escape here) does the same thing in reverse. Both sides then behave correctly for the
value each one saw — the divergence is entirely in the stripping. Closing it means a
Python-whitespace `strip` inside `resolvePath`, i.e. a second whitespace table in the port
and a wider surface than the divergence it removes, for an environment variable nobody sets
with a file separator in it. Registered here instead.

**Any `skillaudit` rule the two runtimes get wrong THE SAME WAY.** Both halves are hand-written
from the same contract, so a rule misread once tends to be misread twice, and the differential
compares them to each other rather than to the contract. MEASURED 2026-09-05: regressing the
version resolution in BOTH runtimes at once — choosing the winning version directory from the
skills that survived `load` and `applyEnabled`, rather than from the `<marketplace>/<plugin>/
<version>/skills` directories on disk — leaves `node tools/conformance/run.mjs --suite
skillaudit` at **94 cases, 0 failures** while `test_skillaudit.py` reports 20 failures and
`runtime-ts/test/skillaudit.test.mjs` reports 20. That is not a hypothetical: it is how the
defect shipped in the first place, in both runtimes, past 71 green conformance cases. What
holds these rules is the fixture README's HAND arithmetic — `tools/conformance/fixtures/
skill-audit/README.md` states, per file, which clause it exists to trigger, and states the
number each WRONG reading answers beside the right one — asserted against the tool on both
sides. A green `--all` says only that the two agree.

**The damaged-member cause clause belongs to whichever `libz` the reference is linked against.**
`docread.py::_read` interpolates `str(zlib.error)`, whose cause phrase is `strm->msg` — a pointer
into the zlib build's own string table — and `docread.ts::isDamagedMember` rebuilds that sentence
by hand from `errno` and `message`. The scaffold matches; the phrase is not the port's to
reproduce. CPython links the platform `libz` (macOS 26.5.2 here: `ZLIB_RUNTIME_VERSION 1.2.12`, for
both `/usr/bin/python3` and the mise 3.12.13) while Node bundles its own
(`process.versions.zlib` = `1.3.1-470d3a2`), and **Apple's `libz` merges two upstream messages
into one string that exists in no `madler/zlib` release** — `invalid literal/length/distance
code`, in place of `invalid literal/length code` and `invalid distance code`. MEASURED
2026-09-06 (job44 U14, `docs/eval-data/2026-09-06-job44-zlib-damaged-member.md`, which carries the corpus, the C
probes and the commands): over 8,037 corrupt raw-deflate members, 6,306 raise on both sides and
**803 of those (12.7 %) print a different sentence on macOS**; substitute a stock madler 1.3.1
built from source for CPython's zlib and the count is **0 of 6,306**; replay the same 803 with
`avail_out = 257`, below `inflate_fast`'s 258-byte threshold, and Apple's `libz` answers the two
upstream strings — so the divergence lives in Apple's `inflate_fast` replacement alone, and the
ten other messages the corpus reaches are identical on both sides. It is a GAP and not a ruling
because **the expected value is a function of the host**: a `ruling:` case pinning two sentences
would be red on Linux and Windows, where CPython links a stock zlib and the two sides agree, and
a parity case pinning agreement would be red on macOS. No fixture is checked in for the same
reason; the four-line builder is in the note. The suite is green today because the one fixture
it has, `corrupt-deflate.docx` (`b"\x07\x00\x00\x00\x00"`, a reserved block type), lands on
`invalid block type` — one of the ten messages both zlibs spell the same way. There is no fix:
the port cannot know Apple's string table, and dropping the cause clause would discard real
information on every platform to paper over one. This **supersedes the narrowed claim in the
bzip2/lzma row and roadmap row 8 (s)**, which predicted a different mechanism — CPython's
`zlib_error` taking its null-`zst.msg` branch. That branch is now shown UNREACHABLE through
`zipfile`: `decompressobj(-15)` sets `wrap = 0` so `Z_NEED_DICT` cannot occur; all 25
`state->mode = BAD` assignments in `inflate.c`/`inffast.c` set `strm->msg`, so `invalid input
data` is dead code; and `Decompress.decompress`/`.flush` both list `Z_BUF_ERROR` beside `Z_OK`
and never raise on it, so `incomplete or truncated stream` is unreachable too — 0 null-`msg`
sentences in 8,037 inputs under either `libz`.

**The URL `--update` asks, and the JSON path it reads the version out of.** PyPI answers
`https://pypi.org/pypi/bantamkit/json` with the version at `info.version`; the npm registry
answers `https://registry.npmjs.org/bantamkit-mcp/latest` with it at the top level as
`version` (measured 2026-09-11: that document is the `latest` dist-tag manifest, 26 keys).
This is a real, deliberate difference and it CANNOT carry a `ruling:` case, because a ruling
is a case that is required to DIFFER and these two never meet in one output — the divergence
produces zero opcodes in any report. So it is pinned PER SIDE instead, by
`update/PINNED PER SIDE: the index each runtime asks, and the document shape it reads` in
`tools/conformance/suites/cli.mjs`, which writes down both URLs, both document shapes and
the 10-second default; and every garbage arm beside it hands the SAME BYTES to both sides,
so the two "the index answered and it was not the index" refusals stay comparable. J46-31,
2026-09-11.

**Amended J65-19, 2026-10-14 (#135): neither runtime fetches a URL of its own any more.** The
version check asks the package manager the install goes through — `npm view --prefix <root>
bantamkit-mcp@latest --json --fetch-retries=0` on the port (the dist-tag's manifest, `version`
at the top level, so the parser is unchanged) and `<sys.executable> -m pip install --dry-run
--no-deps --ignore-installed --retries 0 --disable-pip-version-check -q --report - bantamkit`
on the reference (pip's installation report, format 1, the version at
`install[0].metadata.version`) — so `npm_config_registry`, `.npmrc`, `PIP_INDEX_URL`,
`pip.conf`, `HTTPS_PROXY` and a mirror's auth are honoured by the check exactly as the install
after it has always honoured them. Measured against 0.35.7: with `npm_config_registry` and
`~/.npmrc registry=` set, the port's `fetch` still asked `registry.npmjs.org`. The per-side pin
named above now carries the two COMMANDS and the two document shapes (the reference's
interpreter masked as `<sys.executable>`); `update/every arm asked its package manager through
the seam` compares, unruled, that every arm reached the seam on both sides; and the real
package managers are measured against loopback indexes in `runtime-ts/test/selfupdate.test.mjs`
and `runtime-py/tests/test_selfupdate.py`. `tools/hooks/update-probe.mjs` was NOT changed by this
amendment; it fetched both registries by URL until #201 (job67 J67-9), and now asks through the
same two commands — `selfupdate.indexCommand` / `fetchIndex` from the built port for npm, and the
checkout venv running `bantamkit.selfupdate`'s `index_command()` / `fetch_index` for PyPI.

**Amended J57-5, 2026-09-19: that difference now also has a shape a ruling CAN see.** Since
J57-3 the version each index answered is written into one record on disk, under a key per
registry, and both runtimes read that one file — so the divergence finally meets in an
output and is carried as the `update record's registry key` row in the divergence table
above, with three `ruling:` cases. The paragraph here still stands for the part that never
meets: the URL each runtime asks and the JSON path it reads the version out of remain pinned
per side in `cli.mjs`, because no report contains both.

**A UTF-8 BOM on the update record is NOT a divergence, and there is deliberately no row for
it.** It was a real one for the length of J57-5: the reference opened
`<homedir>/.bantamkit/update-check.json` with `encoding="utf-8"` and `json.loads` refused the
leading BOM by name, so the record was `unreadable` on the Python side, while the port's
`new TextDecoder('utf-8', {fatal: true})` strips a BOM at its default `ignoreBOM: false` and
answered a live `available` — one file, two answers, found by writing the gate and left RED on
purpose rather than hidden. **J57-5b closed it in the runtimes, toward ACCEPTING the BOM**:
`updatecheck.py` reads with `utf-8-sig` and `updatecheck.ts` is unchanged. PowerShell's
`Set-Content` and `Out-File` write UTF-8 WITH a BOM by default, bantamkit must work on Windows,
and a record a reader can plainly act on is not "a shape this reader cannot act on" — which is
this reader's own definition of unreadable. *(Amended 2026-09-21, J62-16; the amendment itself
RESTORED 2026-09-21, J62-22a, after `amendguard check` returned `RECORD-EDITED` on the first
attempt. The sentence immediately above had never been run, and it is FALSE of PowerShell 6+:
measured in `mcr.microsoft.com/powershell:latest`, PowerShell 7.4.2 writes NO BOM from
`Set-Content`, `Out-File`, `>` or `Add-Content`, and `-Encoding utf8` is the alias of
`utf8NoBOM`; only `-Encoding utf8BOM` produces one. Windows PowerShell 5.1 is UNMEASURED — it
needs a Windows kernel this machine does not have. What has to be accepted is the three bytes
`EF BB BF`, whoever wrote them, and the four arms below never depended on the writer. J62-16's
first attempt deleted the corrected sentence from the body to make room for this clause; it is
back verbatim and the correction now only ADDS, because an addition destroys no record.)*
It is **not** a `ruling:`, because a ruling asserts a
difference somebody chose and after J57-5b there is no difference left to assert; the four
`available/utf-8-bom`, `current/utf-8-bom`, `ahead/utf-8-bom` and `unreadable/bom-not-json` arms
in `tools/conformance/suites/updatecheck.mjs` are compared in every table like any other shape,
and they are what proves it. Note that this is a DIFFERENT question from the `json.loads` BOM
refusal ported in `pyDecodeUtf8` above: that port reproduces CPython's refusal inside the JSON
codec, and it stands. This reader strips the BOM before either JSON parser sees the text.

**`--update`'s dispatch: which stream each outcome lands on, and the exit code.** The
sentences are compared for all 25 arms of `selfupdate.update` and so is the refusal BIT,
which is the dispatch's only input. Until J51-6 the mapping from that bit to a stream and an
exit status — stdout + exit 0 for an answer already true, `error: <sentence>` on stderr + exit
1 for everything else including the shapes this flag will not touch — was NOT compared across
runtimes, and this paragraph gave the reason: `runUpdate` took its install shape from
`currentInstall()` with no seam, and this harness does not install its two sides alike, so the
comparison would have compared two ENVIRONMENTS rather than two implementations — the trap
`tools/conformance/ref/install_ref.py` names in its own docstring. **That reason expired at
J51-5 (`01cee52`)**, which gave `runUpdate` an `install` option (default `currentInstall`), so
the port's shape can be handed in. The reference's `_run_update` still takes no arguments; it
is reached by replacing `mcpserver.current_install`, `mcpserver._version` and
`selfupdate.update` (bound to a stub `fetch` and `installer`) for one call — the idiom
`runtime-py/tests/test_selfupdate.py` already uses on the same function, and no product
surface: there is still deliberately no environment variable on either runtime that redirects
the lookup. So the `cli` suite's `update-dispatch/…` block now drives both dispatchers over
eight arms with the shape, the index, the installer and HOME handed in on both sides, and
compares, unruled, the stream and the exit code of every arm but one side to side
(`update-dispatch/<arm>: the stream and the exit code, side to side`), both streams byte for
byte on the three arms that carry no ruled sentence (`up-to-date`, `offline-unreachable`,
`undetermined`), and every arm's exit code per side against a literal. The one arm that
differs is J51-5's kept-install arm, ruled in the AS-7b `ephemeral` row above. The ORDER half of
the dispatch is gated too, as before, by `mcp-report-then-update`: an argv naming both flags
prints the report, writes nothing and never reaches the network on either side. J46-31,
2026-09-11; amended J51-6, 2026-09-15.

**`promptFingerprint.chars` counts different units (job62, J62-3 / J62-9).** The
`UserPromptSubmit` hook arm logs `{sha256, chars, bytes}` for the prompt it answered.
`chars` is `String.prototype.length` on the port and `len(str)` on the reference — UTF-16
code units against code points — so the two agree on everything below U+10000 and part
company on astral characters. MEASURED 2026-09-20 with one probe per side over a prompt
carrying three emoji: the `sha256` is identical and `bytes` is 46 on both, and `chars` is
**40 on the port against 37 on the reference**. It is the same code-unit/code-point class as
the 600/400 cut in the divergence table above, and the same repair would close both — but
unlike that one it never leaves the log, so no conformance case compares it and none can
without the suite reading a hook log field nothing else reads. Named here rather than ruled,
because a `ruling:` would assert the difference is PERMITTED and it is not: it is a defect
whose surface happens to be private. A green `--all` says nothing about it.

**AMENDED 2026-09-20 (job62, J62-10, review): the last four sentences above are wrong, and a
green `--all` now DOES say something about it.** Two things were wrong. *"No conformance case
compares it and none can without the suite reading a hook log field nothing else reads"* —
`tools/conformance/suites/hooks.mjs` already reads hook log records for every case it has
(`runHook` returns them), so the obstacle named was not an obstacle. And *"a `ruling:` would
assert the difference is PERMITTED"* is not how this repository's rulings read: rows 7 and 8
of the table above are ruled and both say in their own text that they are bugs recorded
rather than endorsed. Ungated, the paragraph was exactly the thing this job set out to stop —
a parity claim nobody could rerun. The case exists as of this unit:
`hooks/prompt-fingerprint: chars — code points against UTF-16 code units`, ruled, with an
unruled companion over `sha256` and `bytes` and per-side literals at **62 code points on the
reference against 65 UTF-16 units on the port**. RE-MEASURED here over a 62-code-point prompt
carrying three astral characters: `sha256` identical, `bytes` **71** on both. The earlier
figures (40/37, `bytes` 46) were a different probe string and are left as written. Three red
shapes were run before this was committed: the repair on the port alone reddens the ruling as
STALE and the port literal; the repair on BOTH reddens the ruling and the reference literal;
and a port that changes what it hashes reddens the unruled companion while the ruling stays
green.

**REPAIRED 2026-12-11 (J103-A2).** Node counts code points (`[...prompt].length` in the generated
dispatch; the `hookio.ts` adapter row `promptChars` and its Python half are deleted), so `chars` is
62 on both over the three-emoji prompt (Node 65 before; CHANGELOG npm 61). The ruling is gone:
`hooks/prompt-fingerprint: sha256, chars (code points) and bytes` compares the whole fingerprint,
and `prompt-fingerprint: chars against a literal, 62 code points` holds each side.


## Defects registered against `runtime-py`, not fixed here

A row here is a defect the reference has and the port does not get to fix — either because
closing it is out of the porting unit's layer, or because the port's job is to REPRODUCE the
reference and the disagreement is with CPython rather than with Node. Found while porting:

1. Windows index-budget arithmetic — 13537 bytes on disk against 13472 checked. (The port
   now reproduces it rather than avoiding it; the reference's arithmetic is still the one
   that is wrong, and it is still not fixed here.)
2. `validate_json` lets `SchemaError` / `TypeError` escape. (`_WrappedReferencingError` no
   longer reaches it: job65 answers a pointer to nowhere and an unknown anchor as a sentence,
   and refuses a reference outside the one resource before `validate` runs.)
3. `shiftwork._read_valid` does not catch `UnicodeDecodeError`.
4. `_pinned_store`'s docstring states a false reason.
5. A `pattern` regex divergence. (Closed by job65, #131: the port translates `re`'s grammar,
   and the constructs it cannot translate are refused by both runtimes with one sentence.)
6. `memory/store.py`'s `_rebuild_index` and `_write_fact` call `write_text` with
   `newline=None`, so on Windows the reference writes CRLF into `index.md` and into every
   fact file while the port writes LF. One layer BELOW the operator CLI's streams, which had
   the same defect and were fixed (`fbcf7c8`, see the note under the list). Measured by
   `memorycli`'s `…/tree` cases, which compare each file's bytes rather than a digest, and by
   the `store` suite on a real Windows cell; **not** normalised anywhere in
   `tools/conformance/`, deliberately — `ref/cli_ref.py` sets that rule for the whole
   directory, and a suite that decoded with universal newlines would erase the evidence.
7. `mcpserver.py`'s `index-budget-low` fires at `INDEX_PRESSURE_PERCENT` (90) percent of the
   budget, while the `compact` it names archives only while the index is above
   `budget - reserve`, and `reserve` defaults to the largest surviving index line (capped at
   half the budget). The two thresholds are not the same number, so there is a band in which
   the remedy is a **no-op**: it exits 0 having archived nothing. Measured on a real store —
   largest index line 186 bytes against the default 24000-byte budget — `compact` begins
   archiving only above `(24000 - 186) / 24000` = 99.2%, so the whole 90.0%–99.2% band prints
   a command that does nothing. The port carries the SAME two constants
   (`INDEX_PRESSURE_PERCENT` in `mcp/status.ts`, the same default `reserve` in
   `memory/store.ts`), which is why this is a register entry and **not** a divergence row:
   the two runtimes agree to the byte, and a row above would be false. Not fixed here for the
   same reason as 1 — moving either constant is a product decision in both runtimes at once,
   which is not a porting unit's to make. The sentence deliberately says "archive or shorten
   facts **with** `…`" rather than promising the command is sufficient.

   **CLOSED 2026-09-10 (job46, units J46-4, J46-5 and J46-6).** The entry above stays as
   written — the "not fixed here" sentence is a record of what was true when a porting unit
   wrote it, and it was right that the fix was a product decision in both runtimes at once.
   That decision was taken in job46, and it is one substitution: the default `reserve` keeps
   its promise verbatim ("a fact as big as the biggest one you keep will fit") and only the
   line it is measured from moves, from the one the REFUSAL draws to the one the WARNING
   draws.

   ```
   target = undegraded_index_ceiling(budget) - largest index line
   undegraded_index_ceiling(b) = (INDEX_PRESSURE_PERCENT * b - 1) // 100      # integer only
   ```

   `INDEX_PRESSURE_PERCENT` moved down a layer with it — into `memory/store.py` and
   `memory/store.ts`, re-exported from `mcpserver.py` and `mcp/status.ts` — because `compact`
   cannot clear a warning whose line it cannot see, and a second literal 90 is the defect
   being closed. `runtime-py` at `87cc1f7`, `runtime-ts` at `55575c3`. The `index-budget-low`
   sentence is untouched on both sides: diffed programmatically, the two differ in exactly two
   edit operations, `delete "python -m "` and `replace "." -> "-"`, which is the pre-existing
   CLI-name divergence declared in the table above and nothing else. What did NOT move: the
   eviction order, the half-the-budget cap, and an EXPLICIT `reserve` — a caller that passes
   one gets `budget - reserve` byte for byte, which is the escape hatch `tools/hooks/`'s
   auto-compaction arm now uses.

   **WHAT THE CONFORMANCE CASE PINS**, because a feature is not ported until
   `node tools/conformance/run.mjs --all` compares the two answers. `wire.mjs`'s `index-band`
   session drives a store built to sit strictly inside the band — the report warns, the
   command it names runs, the warning goes away — and four cases PER SIDE, as literals rather
   than as one runtime's answer handed to the other: that the fixture is in the band at all
   (both edges DERIVED from what the session left on disk, never a percentage); that the
   remedy archives and the condition then clears; that a second run archives nothing; and that
   the names, their order and their classes are what the eviction order requires, with
   `feedback` exhausted last. `store.mjs` compares `undegraded_index_ceiling` against
   `undegradedIndexCeiling` over 227 budgets spanning both divisibility classes and both
   signs, with a companion case pinning that the corpus still contains each class.

   **The literals are per side because a differential could not have seen this at all.**
   Measured 2026-09-10: with BOTH halves reverted to the old arithmetic, `--suite memorycli`
   was green over 310 cases and every one of `wire.mjs`'s per-frame comparisons was green;
   only the per-side cases above went red. That is this repository's third named vacuity — a
   symmetric regression — happening to the exact change this entry closes.

   **A percentage is not quoted here on purpose.** The band's lower edge is the constant 90 %;
   its upper edge is `(budget - largest index line) / budget`, a function of store CONTENT.
   The register above measured 99.2 % at a 186-byte largest line, and the same store measures
   98.50 % today at 361 bytes. Neither number is wrong and both are dated.

**Three that were registered here and are now CLOSED**, by the job that built
`tools/conformance/suites/memorycli.mjs`: `memory/__main__.py`'s `_cmd_status`, `_cmd_compact`
and `_cmd_archived` let an unreadable `facts/` escape `main` as a CPython traceback
(`a2c6e20`); the same module printed through `print()` onto `newline=None` streams, so every
line it emitted was CRLF on Windows (`fbcf7c8`); and `MemoryStore.compact` moved an archived
fact with `os.rename`, which raises `FileExistsError` on Windows over an existing
`archive/<name>.md` and replaces silently on POSIX (`d239480`, now `os.replace`, which is
what the port always called).

`MemoryStore.archive` shipped with the same `os.rename` and was closed the same way on
2026-09-05, by review round 5. It is not a fourth entry because it never reached this list —
it was found in review before it merged — but the reachability argument is worth recording,
because it is NOT `compact`'s. `compact` needs a real file already sitting at
`archive/<name>.md`; `archive`'s second guard refuses that outright. What reaches `archive`
is the state the guard cannot see: `_reachable` is `Path.exists()`, which FOLLOWS symlinks,
so a **dangling symlink** at `archive/<name>.md` is an occupied directory ENTRY reported as
absent — measured on macOS, `os.path.lexists` True and `Path.exists` False, both guards
passed, and the move landed on top of the link. `restore`'s forward move has the identical
hole one directory over and is registered in `docs/roadmap-toolbox.md` (z) rather than fixed
here: narrowing a shipped command is a product decision, and this list is for defects the
PORT may not fix, which that is not — it is in both runtimes equally. The rollbacks on
both methods stay `rename` against the port's `pyReplace`, on `d239480`'s terms: they move
back onto a path the forward move has just emptied, so no state tells the two calls apart and
there is no red to demonstrate.

**AMENDED 2026-09-06 (job44, units U7 and U8).** The paragraph above says `restore`'s forward
move "has the identical hole one directory over and is registered in `docs/roadmap-toolbox.md`
(z) rather than fixed here". That was true when it was written and is not true now: (z) was
closed in job44. `restore`'s destination guard checks `os.path.lexists` explicitly and refuses a
dangling symlink by name — `facts/<name>.md already exists but cannot be read as a fact; refusing
to restore over it` — in both runtimes, with the same sentence and the same exit code, so it adds
no row here. **The consequence for `d239480` is the part worth recording**: with that guard
closed, no normal operation of `restore` reaches its forward move with the destination entry
occupied, so the `rename`-versus-`pyReplace` difference is **no longer reachable through
`restore`** either. It joins the two rollbacks in the "no state tells the two calls apart"
bucket instead of standing beside them as the one live case, and this list's live count for that
divergence is now `archive` alone. Two readings behind it, both measured rather than reasoned by
symmetry: `restore`'s `_facts()` pre-read — not its move — is what a dangling link actually met
first, one syscall earlier and through a different door (`docs/eval-data/2026-09-06-job44-restore-guard.md`);
and `archive` is unchanged and PINNED unchanged
(`test_archive_still_replaces_a_dangling_symlink_after_the_restore_guard_change`), because its
own destination guard has no pre-read ahead of it and `Path.replace` still silently replaces a
dangling symlink there.

**AMENDED AGAIN 2026-09-06 (job44, unit F4). The amendment above is IMPRECISE in the one word
that carries it, and so is the sentence it corrects.** It says the `rename`-versus-`pyReplace`
difference at `restore` is "no longer REACHABLE" and that "this list's live count for that
divergence is now `archive` alone". Both are wrong at `c6bfdeb`, and the way they are wrong is
the same: the difference at `restore` was not made unreachable, it was **removed**. Measured by
reading the two files at that commit rather than reasoning from the guard: `runtime-py`'s
`restore` forward move is `source.replace(destination)`, changed from `source.rename(destination)`
in `c6bfdeb` itself — `git show f484c70:runtime-py/src/bantamkit/memory/store.py` still has the
`rename`, `git show c6bfdeb:…` has the `replace`, and the reference's own docstring
("THE FORWARD MOVE IS `Path.replace` AND NOT `Path.rename`") says so. So the guard argument is
true but no longer load-bearing: even with an occupied destination there is now no side to pick,
because both sides call `replace`.

And `archive` is not a live count of one, it is a live count of **zero**. `archive`'s forward
move was moved to `source.replace(destination)` by review round 5 on 2026-09-05 — the paragraph
two above says so itself — against a port that always called `pyReplace`. With `compact` fixed at
`d239480`, `archive` at review round 5 and `restore` at `c6bfdeb`, **every forward move in
`MemoryStore` is `replace` on both runtimes**, and grepping the two files at `c6bfdeb` finds the
only remaining `rename` calls on the reference to be `destination.rename(source)` in `archive`'s
and `restore`'s rollbacks — the two the paragraph above already puts in the "no state tells the
two calls apart" bucket. `d239480`'s divergence has no live case left anywhere in this store.

What `archive` IS still alone in is a different fact, and conflating the two is how the wrong
count got written: `archive`'s destination guard is deliberately still `_reachable` alone, so a
dangling symlink at `archive/<name>.md` is still silently replaced there — pinned by
`test_archive_still_replaces_a_dangling_symlink_after_the_restore_guard_change`. That is a guard
difference between two methods of the SAME runtime, not a difference between the runtimes, and it
belongs in no divergence row at all.

They are named here rather than listed above because this list
is for what is **not** fixed, and a closed item left in it is a stale record. None of the
three was ruled: a ruling is the price of a DELIBERATE difference, and an operator CLI that
answers a permission error with a stack trace is not a decision anybody made. The measurement
and the reasoning for each live in `memorycli.mjs`'s header, beside the cases that now
compare the fixed behaviour.

So the sentence this section used to open with — "`runtime-py/` is the reference and was not
modified" — is no longer true, and is removed rather than qualified. What is still true is
narrower and is the rule above: the port does not get to change the reference to make its own
comparison easier. It may hand a defect BACK, and three were.

**Unmeasured, registered rather than guessed:** `cli.ts`'s `--assets-root` output writes `\n`
where the reference's text-mode stdout would write `\r\n` on Windows. No case compares the
two, so this is a suspicion with a location, not a measurement. It is now the only unmeasured
member of its class: the same defect on the memory CLI's streams **was** measured — 27 CRLFs,
19 of them written into `sys.stdout`/`sys.stderr` by `argparse` itself from frames no call
site owns, which is why the fix reconfigures the streams rather than sweeping the `print()`
calls — and item 6 above is what that measurement left open one layer down. `--assets-root`
is the same shape and has simply never been run on Windows by anything that compared it.

## The unported Python modules, one verdict per row

`docs/roadmap-agent-stack.md` AS-6 named sixteen `runtime-py/src/bantamkit/` modules with no
`.ts` counterpart and left them unaudited. J46-2 re-derived the list rather than trusting
AS-6's, because a name-only diff produces false rows — a module can have a counterpart under a
different name (`mcpserver.py` → `mcp/server.ts`, already caught by AS-6) or have its function
folded into another module's file rather than shipping as its own.

**Re-derivation, run clean:**

```
comm -23 \
  <(find runtime-py/src/bantamkit -name '*.py' ! -name '__init__.py' ! -name '__main__.py' \
      | sed 's#runtime-py/src/bantamkit/##; s#\.py$##' | sort) \
  <(find runtime-ts/src -name '*.ts' \
      | sed 's#runtime-ts/src/##; s#\.ts$##' | sort)
```

Run clean, this prints exactly fifteen names, sorted:

```
agent
budget
client
criticreplay
critique
docmanifest
evalrun
filegraph
loopguard
mcpserver
memory/divergence
pdfread
profile
structured
textutil
```

**Amended job73 C2 (#206):** `runtime-ts/src/client.ts` now exists, so the command above prints fourteen names and `client` drops out of it. The port is a SUBSET (the drafter's chat call only); the `client` row in the divergence table above says what is not ported, and the `client` row in the verdict table below is kept as the record of why the rest stays unported.

That is AS-6's own sixteen minus `repomap` — `runtime-ts/src/repomap.ts` now exists (AS-6
flagged this row `(J45-10 pending)`; it has since landed), which a bare path-and-suffix diff
already resolves correctly on its own, no rename table needed. Two of the remaining fifteen
are still false rows, found not by name but by reading the actual code:

- **`mcpserver`** — AS-6 already named its counterpart: `mcp/server.ts`. Dropped, per AS-6's
  own caveat.
- **`docmanifest`** — not caught by AS-6. `docmanifest.py` exists only to stop `evalrun.py`
  and `mcpserver.py` from hand-building the same manifest-entry dict twice and drifting (its
  own docstring names the drift this fixed: two different `document_no_rows`-shaped sentences
  for a zero-row part). `runtime-ts` has no second caller to drift against — only
  `mcp/server.ts` reads a document on that side — so the port folds `manifest_entries` /
  `package_entries` / `document_no_rows` inline into the `bantamkit_read` case
  (`runtime-ts/src/mcp/server.ts`, the `documentManifest(...)` call building the same entry
  shape `docmanifest.py` builds), rather than factoring out a module with only one caller.
  Same output, verified on the wire by `tools/conformance/suites/wire.mjs` and
  `tools/conformance/suites/docread.mjs`. Dropped from the list; this is the new finding this
  unit adds to AS-6's own audit.

That leaves **thirteen real rows** — three fewer than AS-6's sixteen: `repomap` (now ported),
`mcpserver` (renamed, already known) and `docmanifest` (inlined, newly found here) are the
difference.

**How "dead" was decided.** Not by reading — by an anchored import grep run separately for
each name, over `runtime-py/src`, `runtime-py/tests` and `tools/`:

```
grep -rn '^from bantamkit\.<name> import\|^from bantamkit import <name>\|^import bantamkit\.<name>\b' \
  runtime-py/src runtime-py/tests tools
```

Every one of the thirteen came back with at least one real import (never only a docstring
mention — `evalrun.py`'s and `docmanifest.py`'s prose mentions of each other were checked and
excluded this way). **Zero rows are dead.**

| module | verdict | why |
|---|---|---|
| `evalrun` | research-and-documented | The eval harness itself. `docs/architecture.md`: "**Measurement** is not a product layer — it is the boundary keeper: `evalrun.py` produces the evidence…". Not a console script (`runtime-py/pyproject.toml`'s only `[project.scripts]` entry is `bantamkit-mcp = bantamkit.mcpserver:main`); `mcpserver.py`'s one `evalrun` hit is a comment, not an import. |
| `agent` | research-and-documented | `docs/architecture.md`'s layer table names `agent.py` as Layer 1 and states the port "implements Layers 1 + 3 and whatever Layer-5 surface it wants" — Layer 1 is not owed whole. Its only product-surface-adjacent caller is `memory/component.py`, whose port (`runtime-ts/src/memory/component.ts`) documents the check directly: "`setup()` and `batch()`, the only two consumers of `Agent`. The prep probe traced a real stdio server through the tools and both resource templates: neither is reachable from the MCP surface." |
| `budget` | research-and-documented | `budget.py`'s own docstring: "Layer 1 — a global spend governor for one agent run". Reached only through `agent.py`/`evalrun.py`, both above — same unreachable-from-MCP finding applies transitively. |
| `client` | research-and-documented | `docs/porting.md` already states it, measured with `sys.settrace`, not guessed: "`client.py` and `memory/divergence.py` execute **zero** call-time lines on the MCP path" (§"What the port actually covers"). Its `BantamError` base class already has a named counterpart — `runtime-ts/src/errors.ts` opens "The error base the Python runtime exposes from `bantamkit.client` as `BantamError`." The remainder (`ModelClient`, `OpenAICompatible`, `Message`/`ToolCall`/`Usage`) is the eval harness's LLM transport and reaches only `agent.py`/`evalrun.py`/`critique.py`/`structured.py`/`criticreplay.py`/`budget.py` — confirmed by checking `assets.load_tool_asset` (what `mcpserver.py` actually calls) returns a plain `dict`, never the `client.Tool` dataclass that `assets.load_tool` (the eval-harness variant, unused by `mcpserver.py`) constructs. |
| `profile` | research-and-documented | `profile.py`'s own docstring: "Layer 4 — named tunable profiles". `docs/architecture.md`: "Layers 2 + 4 are pure asset-pack data, shared verbatim across runtimes" — the data (`assets/profiles/`) is already shared; the code that reads it for the agent loop's tunables is not owed since every caller (`agent`, `budget`, `critique`, `loopguard`, `structured`, `evalrun`) is itself unreachable from the MCP surface. |
| `loopguard` | research-and-documented | `loopguard.py`'s own docstring: "Layer 1 — consecutive identical-observation detection on tool calls". Attaches only via `Agent.use(...)`; same unreachable-from-MCP finding as `agent`. |
| `structured` | research-and-documented | Layer 1 gate mechanics (`docs/architecture.md`'s layer table: "gate mechanics in `critique.py` / `structured.py`"). Reached only through `agent.py`/`critique.py`/`criticreplay.py`/`evalrun.py`. |
| `critique` | research-and-documented | Same Layer 1 gate-mechanics citation as `structured`; `CritiqueGate` is constructed only by `evalrun.py` and `criticreplay.py`, neither reachable from `mcpserver.py`. |
| `criticreplay` | research-and-documented | Names its own layer in its own docstring: "Layer: Measurement. It reads Contract assets (rubrics) and the frozen suite read-only, calls Transport (`client.py`) and Core (`structured()`), and adds nothing to either." Used only by `tools/pinharness/` and its own tests. |
| `filegraph` | research-and-documented | `assets/tools/file_graph.json` declares `"surfaces": ["agent"]` — never `"mcp"`. `docs/filegraph.md` documents it as an `Agent.use(...)` component. `runtime-ts/src/mcp/server.ts` itself names the gap it deliberately leaves open: "of the thirteen manifests (`document_list`, `document_read`, `file_graph`) claim only `agent`." Matches this repo's own prior finding (`filegraph-serves-evalrun-not-the-operator`), re-confirmed here from the asset file and the port's own comment rather than quoted from memory. |
| `textutil` | research-and-documented | Its two real functions (`truncate`, `truncate_counted`) are imported only by `agent.py` (observation truncation in the research agent loop), `contract.py`'s `render_evidence` (critic-transcript rendering, called only by `critique.py`'s `CritiqueGate` — unreachable from MCP), and `filegraph.py` (unreachable, above). `docread.py`, the one product-surface reader, does **not** import it — `docread.page()`'s own docstring explains it computes `dropped` bytes itself, deliberately "WITHOUT `textutil.truncate`'s in-band marker"; `docread.ts` ports that inline byte-accounting directly (`dropped = size - utf8Length(text)` and siblings), which is why row/page truncation is already cross-runtime-conformance-tested without a `textutil.ts`. |
| `memory/divergence` | research-and-documented | `docs/porting.md` already states it (same sentence as `client`, above): executes zero call-time lines on the MCP path. Confirmed independently here: not imported by `memory/__main__.py` (the CLI) or `mcpserver.py` — only re-exported by `memory/__init__.py` and used by its own tests. It is a read-only instrument comparing this repo's memory store against Claude Code's own native store (its docstring: "Do two memory stores hold the same facts? A read-only instrument, owning no writer"), which is a fact about two things neither runtime serves as a tool. |
| `pdfread` | **product-and-must-port** | The one row that is actually owed. `docread.py` imports it directly (`from bantamkit import pdfread`) and `mcpserver.py`'s `bantamkit_read` reads PDFs through `docread.extract` in production. This is not a new finding — `docs/porting.md`'s own "pdf, doc and rtf on Node" divergence row already tracks it, with `ruling:` cases in `tools/conformance/suites/docread.mjs` and `wire.mjs` and a refusal-bit companion case, satisfying the deliberate-divergence bar. What is new here: that row's own text says "**job44 ports `pdfread`**", and job44 (`fix/job44-register-drain`, per `docs/conformance.md`) was the register-drain job, not a PDF port — `runtime-ts/src/docread.ts`'s `NODE_REFUSED` set still contains `'pdf'` today, and `docread.ts` still refuses it with "pdf is not readable by the Node server yet". The divergence row's promise is unfulfilled; the port remains owed. What would have to move: a hand-rolled PDF text extractor in `runtime-ts` under the no-new-dependency rule, the same shape as `pdfread.py`'s own (tokenizer, object graph via the `N G obj` linear scan, `ObjStm` expansion, `ToUnicode`/simple-font/`Differences` character provenance) — `pdfread.py`'s own docstring is effectively the spec for it. Not done in this unit (out of scope: audit, not port). |

**Counts:** 1 product-and-must-port (`pdfread`), 12 research-and-documented, 0 dead. 13 rows
total, against AS-6's 16 (the three-row difference is `repomap`, `mcpserver`, `docmanifest`,
explained above).

**For J46-3, on `evalrun`.** What imports it: `bantamkit/__init__.py` (`CONFIGS`,
`format_report`, `run_suite`), `criticreplay.py` (`TrackingClient`), and a chain of
`runtime-py/tests/test_document_*.py` files plus `tools/devteam/build_tasks.py`. Nothing in
`mcpserver.py` imports it (its one hit there is a comment). What it pulls in, transitively:
`docmanifest`, `agent`, `assets`, `budget`, `client`, `contract`, `critique`, `docread`,
`filegraph`, `loopguard`, `profile`, `structured` — i.e. essentially every module in this
table plus the two shared, already-ported modules (`assets`, `contract`, `docread`). It is
the hub that gives all the Layer-1/3/4/Measurement modules above their only import path; it
has no CLI entry point of its own (no `[project.scripts]` binding, `python -m` only) and no
MCP tool advertises it. For it to reach a surface, either a new MCP tool or CLI subcommand
would have to call `run_suite`/`format_report` directly — nothing today does.

**AMENDMENT (J46-3, AS-3's decision, checked rather than accepted).** AS-3
(`docs/roadmap-agent-stack.md`) names two honest endings for `evalrun` — port it to
`runtime-ts` with a CLI on both sides, or record here that it is a research tool shipping on
**neither** surface — and forbids the third, silence. **The ending is: neither surface,
recorded.** `evalrun`'s own `research-and-documented` verdict above already points this way;
this amendment is the three-part check AS-3's gate demands before taking that ending, run
against the repo rather than assumed:

1. *Not on the surface today.* Same finding as J46-2's paragraph above, re-run independently:
   `grep -n '\[project.scripts\]' -A2 runtime-py/pyproject.toml` shows the one entry,
   `bantamkit-mcp = "bantamkit.mcpserver:main"`; `grep -n evalrun runtime-py/src/bantamkit/mcpserver.py`
   returns one line, a comment, not an import. TRUE.
2. *Porting buys nothing a user can call, for a cost that recurs.* `wc -l
   runtime-py/src/bantamkit/evalrun.py` = 1999 — the "~2000 lines" AS-3 names. Combined with
   check 1 (nothing calls it today, on either side), a port adds a maintenance surface with no
   caller at the end of it. TRUE, and it follows from check 1 rather than being separate.
3. *It reaches for something the pure-node ruling forbids.* Not a feeling about imports —
   traced. `evalrun.py` line 18 is `import yaml`; line 382 is
   `yaml.safe_load(f.read_text(encoding="utf-8"))`, parsing arbitrary task files
   (`assets/evals/tasks/*.yaml`) — e.g. `shop-stock-total.yaml` has a nested mapping
   (`scoring: {kind, expected}`), a list (`tools: [...]`), and a block scalar (`prompt: |`).
   The only YAML code on the Node side, `runtime-ts/src/memory/pyyaml.ts`, is not a general
   parser and says so in its own header: "this is not a YAML emitter. It is PyYAML's emitter
   for one document shape: a root-level block mapping whose values are strings, `null`, or
   lists of strings. Everything outside that shape throws rather than guessing." A
   `scoring:`/`tools:`/`prompt: |` document is outside that shape on every count. The
   dependency this file's own "Four libraries rejected" section (`js-yaml` for the emit side)
   already turned away is exactly what a general parse would need to reach for again, and the
   no-new-runtime-dependency invariant forbids adding it. TRUE.

All three hold, so the decision stands: **`evalrun` ships on neither `runtime-py`'s product
surface nor `runtime-ts`, and that is a recorded fact, not a gap.** J46-2's verdict
(`research-and-documented`) does not contradict this — it is the same conclusion, reached
first from reachability rather than from AS-3's three-part test.

**Whether this is a `ruling:` case.** No. This file's own convention (see the "Where the two
runtimes deliberately differ" rulings, e.g. the charset and compression rows above) reserves
`ruling:` conformance cases for a divergence that pins **wording both runtimes emit** for the
same call — the kind of thing a future edit could silently drift. This row is the other kind:
a module with no counterpart on the other side at all. There is no call either runtime answers
where the presence or absence of `evalrun.ts` produces a wording difference to pin, and no
refusal bit to compare, because `evalrun` is unreachable from both MCP surfaces — there is no
user-facing call on either side that this ending could make diverge. `agent`, `budget`,
`profile`, `loopguard`, `structured`, `critique`, `criticreplay`, `filegraph`,
`textutil` and `memory/divergence`, above, are the same kind of row and none of them carries a
`ruling:` case either, for the same reason. A ruled case here would be unpinnable — there is
no observable behaviour on either side for it to hold constant — so adding one would be a case
that can never fail, which is worse than no case.

## Generated modules: `workplan`, the fact-file codec, `pricing`, `jobbudget`, the event log, the token ledger, the log segment, the usage ledger, retrieval, the memory store, the native layer, the queries sidecar, the layers, the dream, the component, the storage lock, the hot index, the cold index, retention, the capability tiers, shift work and the skill catalogue are compiled from TypeScript (#314, #315, #316 G1, G2, G3, G4, G5, G6)

Since #314 (J85-3) the Python work planner is not a port. `runtime-ts/src/workplan.ts` is the
one source; `tools/ts2py` (Rust, `tools/ts2py/SUBSET.md`) compiles it to
`runtime-py/src/bantamkit/_generated/workplan.py`, with its JS-semantics support in
`_generated/_ts2py_runtime.py`. `bantamkit/workplan.py` is a 50-line shim that keeps the public
names (`plan`, `touches_refusal`). The hand-written 311-line planner is gone;
`tools/conformance/ref/workplan_ref.py` still imports `bantamkit.workplan` and so now runs the
generated code.

**Every generated file is committed**, so `pip install`, `python -m build` and the wheel need no
Rust. After any edit to `workplan.ts`, `memory/pyyaml.ts`, `memory/factfile.ts`, `pricing.ts`,
`jobbudget.ts`, a G2/G3/G4 module (`memory/store.ts`, `memory/native.ts`, `memory/queries.ts`, `memory/layers.ts`, `memory/dream.ts`, `memory/component.ts`, `storage/lock.ts`, `storage/hotindex.ts`, `storage/coldindex.ts`, `storage/retention.ts`, `storage/tiers.ts`, `storage/index.ts`, G5, `shiftworkcore.ts` and `shiftwork.ts` and, G6, `skilllabel.ts`, `skillfile.ts`, `skillhost.ts`, `skillaudit.ts`, `memory/skills.ts`, `skilldraftcore.ts`, `skillinstallcore.ts`, `skillminecore.ts`, `skillpromote.ts`, `skillreport.ts` and `skillproposecore.ts` and, G7, `statusline.ts`, `touch/log.ts`, `touch/context.ts`, `touch/refs.ts`, `replynative.ts`, `touch/summary.ts`, `touch/repo.ts`, `touch/bashturn.ts`, `touch/graph.ts`, `touch/recallfile.ts`, `hooknative.ts` and `hookadapter.ts` and, G8, `htmlentities.ts`, `charsets.ts` and `repomap.ts` and, G11, `experiment.ts`, `assets.ts`, `contractdoc.ts`, `contractrender.ts`, `schemacheck.ts` and `contract.ts` among them) or `tools/ts2py`, regenerate from the repository root (all five; each is
deterministic, so an unchanged input rewrites the same bytes):

```
cargo run --release --manifest-path tools/ts2py/Cargo.toml -- --config tools/ts2py-bantamkit/ts2py.toml runtime-ts/src/workplan.ts \
  -o runtime-py/src/bantamkit/_generated/workplan.py --runtime-module ._ts2py_runtime
cargo run --release --manifest-path tools/ts2py/Cargo.toml -- --config tools/ts2py-bantamkit/ts2py.toml \
  runtime-ts/src/memory/pyyaml.ts runtime-ts/src/memory/factfile.ts \
  --out-dir runtime-py/src/bantamkit/_generated --runtime-module ._ts2py_runtime
cargo run --release --manifest-path tools/ts2py/Cargo.toml -- --config tools/ts2py-bantamkit/ts2py.toml \
  runtime-ts/src/pricing.ts runtime-ts/src/jobbudget.ts runtime-ts/src/storage/logsegment.ts \
  runtime-ts/src/eventlog.ts runtime-ts/src/tokenledger.ts runtime-ts/src/memory/usage.ts \
  runtime-ts/src/memory/retrieval.ts runtime-ts/src/memory/store.ts runtime-ts/src/memory/native.ts \
  runtime-ts/src/memory/queries.ts runtime-ts/src/memory/layers.ts runtime-ts/src/memory/dream.ts \
  runtime-ts/src/memory/component.ts runtime-ts/src/storage/lock.ts runtime-ts/src/storage/hotindex.ts \
  runtime-ts/src/storage/nativefact.ts runtime-ts/src/memory/grantconfig.ts \
  runtime-ts/src/storage/coldindex.ts runtime-ts/src/storage/retention.ts \
  runtime-ts/src/storage/tiers.ts runtime-ts/src/storage/index.ts \
  runtime-ts/src/shiftworkcore.ts runtime-ts/src/shiftwork.ts runtime-ts/src/skilllabel.ts \
  runtime-ts/src/skillfile.ts runtime-ts/src/skillhost.ts runtime-ts/src/skillaudit.ts \
  runtime-ts/src/memory/skills.ts runtime-ts/src/skilldraftcore.ts \
  runtime-ts/src/skillinstallcore.ts runtime-ts/src/skillminecore.ts runtime-ts/src/skillpromote.ts \
  runtime-ts/src/skillreport.ts runtime-ts/src/skillproposecore.ts runtime-ts/src/statusline.ts \
  runtime-ts/src/touch/log.ts runtime-ts/src/touch/context.ts \
  runtime-ts/src/touch/refs.ts runtime-ts/src/replynative.ts runtime-ts/src/touch/summary.ts \
  runtime-ts/src/touch/repo.ts runtime-ts/src/touch/bashturn.ts \
  runtime-ts/src/touch/graph.ts runtime-ts/src/touch/recallfile.ts runtime-ts/src/hooknative.ts \
  runtime-ts/src/hookadapter.ts runtime-ts/src/htmlentities.ts runtime-ts/src/charsets.ts \
  runtime-ts/src/repomap.ts runtime-ts/src/errors.ts runtime-ts/src/docerror.ts runtime-ts/src/docread.ts \
  runtime-ts/src/versioncmp.ts runtime-ts/src/updatecheck.ts runtime-ts/src/mcpreport.ts \
  runtime-ts/src/hostinstall.ts runtime-ts/src/selfupdatecore.ts runtime-ts/src/jsondepth.ts \
  runtime-ts/src/experiment.ts runtime-ts/src/assets.ts runtime-ts/src/contractdoc.ts \
  runtime-ts/src/contractrender.ts runtime-ts/src/schemacheck.ts runtime-ts/src/contract.ts \
  --out-dir runtime-py/src/bantamkit/_generated --runtime-module ._ts2py_runtime
cargo run --release --manifest-path tools/ts2py/Cargo.toml -- --config tools/ts2py-bantamkit/ts2py.toml \
  --emit-runtime runtime-py/src/bantamkit/_generated/_ts2py_runtime.py
cargo run --release --manifest-path tools/ts2py/Cargo.toml -- --config tools/ts2py-bantamkit/ts2py.toml \
  --emit-adapters runtime-py/src/bantamkit/_generated/_ts2py_adapters.py
```

`--config tools/ts2py-bantamkit/ts2py.toml` is bantamkit's host file (#337): the compiler in
`tools/ts2py` is its own package and holds no bantamkit name, so the adapter rows, the adapter
module (`tools/ts2py-bantamkit/adapters.py`) and the names the headers print come from that file.
Without it every import of a module outside the call is refused.

(`~/.cargo/bin/cargo` when cargo is not on PATH.) Output is deterministic, so an unchanged
source regenerates byte-identical files.

**Two gates.** `runtime-py/tests/test_ts2py_fresh.py` fails when line 2 of a committed module,
`# source-sha256: <hex>`, no longer equals sha256 of its TypeScript (`workplan.py` ↔
`workplan.ts`, and since #315 `pyyaml.py` ↔ `memory/pyyaml.ts`, `factfile.py` ↔
`memory/factfile.ts`, and since #316 G1 `pricing.py` ↔ `pricing.ts`, `jobbudget.py` ↔
`jobbudget.ts`), when the committed runtime differs from `tools/ts2py/python/ts2py/runtime.py`, when
the committed adapters differ from `tools/ts2py-bantamkit/adapters.py` with its runtime import filled
in (both in their SHIPPED form since J90-P2: `--emit-runtime` / `--emit-adapters` leave the
full-line comments and the docstrings in the source, statement for statement the same code,
`tools/ts2py/tests/shipped.rs` and `tools/ts2py-bantamkit/tests/shipped_adapters.rs`; the test spells the same rule), or when `_generated/` holds a `.py` the test does not name. Every failure message prints the
commands above. It needs no Rust. (J86-3 proved each red once: one byte appended to `factfile.ts`,
a line appended to the committed adapters, a stray `_generated/stray.py`; 3 failed, 6 passed.) `node tools/conformance/run.mjs --suite ts2py` recompiles the
TypeScript fresh on every run and compares Node, the fresh module and `bantamkit.workplan`
against the 148 expected answers in `tools/conformance/fixtures/workplan-cases.json`, with no
rulings. `runtime-py/tests/test_workplan.py` reads the same file. Since J85-5 the same suite also
compiles with the committed flags (`--runtime-module ._ts2py_runtime`, `--emit-runtime`) and
byte-compares the output with the committed files, so a hand-edited body, or a change to
`tools/ts2py` that was never regenerated, is red with the regenerate command; the sha256 header
alone could not see either. Since #315 (J86-3) that covers EVERY generated file: `workplan.py`,
`pyyaml.py`, `factfile.py`, `_ts2py_runtime.py` and `_ts2py_adapters.py`, each compiled with the
flags above, and `committed/coverage` lists `_generated/` so a committed file without a fresh
compile (or the reverse) is red. Proved red once: a line appended to the committed `pyyaml.py`
and a stray `_generated/stray.py` failed `committed/pyyaml.py` and `committed/coverage` (2 of
452 cases). Since J90-RF (F2) the pytest file makes the same body compare when cargo is present (on PATH
or at `~/.cargo/bin/cargo`): it runs the five commands into a scratch directory and compares every
committed module byte for byte (`test_generated_body_is_what_ts2py_writes[<module>]`), so a
hand-edited body is refused by both gates, as CLAUDE.md says; without cargo those 26 tests (37 since G6) skip
with that reason and the header tests still run. Proved red on a hand edit of
`_generated/retention.py` whose header still matched (1 failed, 72 passed).

**Python-side behaviour changes, all toward Node.** The hand-written planner disagreed with the
TypeScript on 8 fixture cases, which J85-2 carried as `ruling:` cases (`KNOWN_LEGACY_FINDINGS`,
now deleted). The switch fixes each one on the Python side. The Node side does not move:

| Case | Python before | Python now = Node |
|---|---|---|
| `ts/shape-no-id` (library `plan`) | raised `KeyError: 'id'` | refusal `nodes[0].id must be a string` |
| `adversarial/touches/1e21` | sentence printed `1000000000000000000000` (Python `repr`) | `1e+21` |
| `adversarial/touches/1e-7` | printed `1e-07` | `1e-7` |
| `adversarial/touches/object-nested-floats-and-keys` | nested `3.0` kept as `3.0`; keys in insertion order | `3`; array-index keys first, as `JSON.stringify` orders them |
| `adversarial/touches/object-array-index-keys` | keys in insertion order | array-index keys first, ascending (`"2"`, `"10"`, then `"b"`) |
| `adversarial/touches/object-in-list` | nested `1.0` printed `1.0` | `1` |
| `adversarial/priority/2^53-plus-one-ties-in-js` | `9007199254740993` outranked `9007199254740992` (exact ints) | they tie as doubles; insertion order decides |
| `adversarial/touches/int-beyond-2^53` | printed the exact `12345678901234567890` | the rounded double `12345678901234567000` |

The `work_plan` MCP tool still raises `KeyError('id')` for a node with no `id`
(`--suite workplan` `tool/no-id`, `test_sdk_wire_text.py`). `mcpserver.py`'s handler maps the
planner's `nodes[<i>].id must be a string` back to that `KeyError` when node `<i>` is a dict
with no `id` key. The planner stops at the first faulty node, which is where the old
`node["id"]` raised, so the tool's answer is unchanged for every input.

**One `work_plan` change on the Node side (J85-5, review finding F5, older than #314).** The
reference read `node["id"]` inside its shape pass, in input order, so a fault in an EARLIER node
was the answer and a later node's missing `id` was never reached. `runtime-ts/src/mcp/server.ts`'s
`planNodes` instead checked every node for an `id` before the planner ran, so the port raised
`Error executing tool work_plan: 'id'` where the reference refused the earlier node. Node was the
wrong side (its own comment says it reproduces the reference) and is fixed: it now maps the
planner's `nodes[<i>].id must be a string` back to the raise only when node `<i>` is a dict with
no `id`, the seam `mcpserver.py` uses. Python does not move. Pinned by four `--suite workplan`
cases, red against the old port on the first three:

| Input (`nodes`) | Node before | Both now |
|---|---|---|
| `[{id:'a', depends_on:5}, {depends_on:[]}]` (`tool/no-id-after-depends_on-fault`) | raised `'id'` | `nodes[0].depends_on must be a list of strings` |
| `[{id:7}, {depends_on:[]}]` (`tool/no-id-after-int-id`) | raised `'id'` | `nodes[0].id must be a string` |
| `[{id:'a', touches:'x'}, {depends_on:[]}]` (`tool/no-id-after-touches-fault`) | raised `'id'` | `node a touches "x", which is not a plain relative path` |
| `[{depends_on:[]}, {id:'b', depends_on:5}]` (`tool/no-id-before-a-fault`) | raised `'id'` | raises `'id'` (unchanged) |

**Inputs only a Python caller can build.** JSON has no tuples, so neither MCP surface nor
`shiftwork` can produce these. A top-level `tuple` of nodes is still accepted: the shim turns
it into a list, because the old planner took any sequence. `plan(nodes=...)` by keyword still
works. Two cases changed and are recorded here instead of patched: a nested `tuple` for
`touches` used to be refused with a sentence and now raises `TypeError: ts2py: JSON.stringify of
tuple is outside the subset`. A top-level `dict` used to be refused `nodes[0] must be an object`,
because the old planner iterated its keys, and now raises `TypeError` (`.entries() on dict`).
`None` raised `TypeError` before and still does. Two more, found by the J85-R review (F6): a
`tuple` used as a **node** (`plan([("a",)])`) used to be refused `nodes[0] must be an object` and
is now refused `nodes[0].id must be a string`, because the generated code reads a property of a
non-object as `undefined`; and a **generator** of nodes used to return an empty plan
(`{"batches": [], "sequence": [], "width": 0}`, wrongly: the old planner exhausted it in its shape
pass and planned nothing) and now raises `TypeError: ts2py: .entries() on generator is outside
the subset`. The shim stays as it is. The reviewer's judgement, which these four changes rest on:
no caller can produce any of them. The three callers, `shiftwork.py:768`, `shiftwork.py:2093` and
the `work_plan` MCP tool (`mcpserver.py:1817`), all pass a `list` of `dict`s that came from JSON
(`json.loads` of a checkpoint or ticket file, or the MCP request), and JSON has no tuples or
generators.

### The fact-file codec (#315)

Since #315 (J86-3) runtime-py reads and writes fact files through code compiled from
`runtime-ts/src/memory/factfile.ts` and `pyyaml.ts`, the codec the Node server uses:
`_generated/factfile.py` (643 lines) and `_generated/pyyaml.py` (750 lines), which import each
other, the shared `_ts2py_runtime.py` and `_ts2py_adapters.py` (60 lines). The seam is one
hand-written module, `runtime-py/src/bantamkit/memory/factcodec.py`:

- `load_frontmatter(text)` (re-exported from `memory/store.py`, where the hot index, the tests and
  the conformance refs import it) is the generated `parse_frontmatter`, its values converted to
  the ones `yaml.safe_load` builds; `MemoryStore._read_fact` and the hot index read through it.
- `fact_text(fact)` is the generated `format_fact`; `MemoryStore._fact_text` is now that call, so
  `_write_fact`, `dream`'s size estimate and `merge` all write through it.
- The hand-written frontmatter assembly and the `yaml.safe_dump` call that were `_fact_text`, and
  the libyaml / pure-loader pair that was `load_frontmatter`, now exist ONLY as the two fallbacks
  `_pyyaml_fact_text` and `_pyyaml_load`, in that file.

**Generated first, PyYAML where it refuses (user ruling 2026-11-15, #315 option A).** Where the
generated codec refuses a frontmatter (the eight #120 shapes, a mapping two levels down, a quoted
key, any other named refusal) or a fact (a collection appearing twice, which PyYAML writes as an
anchor and alias; an array-index key in a nested map), the file is read by `yaml.safe_load` plus
`well_formed_frontmatter`, or written by `yaml.safe_dump`, exactly as before #315. An EMPTY
generated read also goes to PyYAML: `''` and a comment-only frontmatter read as `{}` there and as
`None` in PyYAML, and the store's sentence for that file is `frontmatter is not a mapping`.
Two more triggers since J86-6 (the J86-R review), each a case where the generated answer cannot be
turned into exactly what `safe_load` builds, so it is not guessed: a frontmatter holding any `\r`
(the generated codec reads `name: on\r` as the text `'on\r'`, PyYAML breaks the line and reads
`True`; the store reads with universal newlines, the seam's other callers need not), and a mapping,
at any depth, in which two raw keys become one native key (`k:\n  yes: 1\n  on: 2\n  yes: 3\n` is
`{True: 3}` to PyYAML, which assigns in file order, and the codec's text-keyed answer had already
merged the two `yes` entries, so folding it gave `{True: 2}`). The read cache keeps only generated
answers and is bounded by 4,096 entries AND 4 MiB of key text (`sys.getsizeof`), emptied when
either is reached; a text over 32 KiB is never kept.

**The adapters, and why each is faithful.** The generated code holds a `PyScalar` where PyYAML
holds an `int`, `bool`, `float`, `date` or `datetime`. `factcodec._native` builds the Python value
from the scalar's type and `str()` text (`int(text)`, `float(text)` of a `repr`,
`date.fromisoformat`, `datetime.fromisoformat` of `isoformat(' ')`, `text == "True"`) and CHECKS it:
the value must print as the scalar's `text`, or the read goes to PyYAML. A key the codec keys by
its text but YAML resolves to a non-string (`on:`, `null:`) is keyed by its PyYAML value, so the
mapping `load_frontmatter` returns is the one `safe_load` returned. Writing, `factcodec._scalar`
spells each Python scalar as `SafeRepresenter` does (`true`, `str(int)`, `represent_float`, `isoformat`)
and hands that to the generated `construct_plain`; the scalar must come back with exactly that
spelling as its `yaml`, or the write goes to PyYAML. A set, bytes, a tuple, a non-text key in a
nested map, a shared collection, or a `date`/`datetime` OBJECT met twice (PyYAML anchors those too:
`ignore_aliases` exempts only `None`, `()`, `str`, `bytes`, `bool`, `int`, `float`) is refused
before the codec sees it, so PyYAML writes its `&id001` exactly as before. The four ts2py adapters
(`pyFloatRepr` = `repr(float)`, `pyStrip` = `str.strip()`, `TextDecoder`, `Date`) are J86-1's, in
`tools/ts2py/RULES.md` (*Adapters*); the store does not call `decode_fact_bytes` or `today_local`.

**What moved, and only this (both toward Node; `before` is runtime-py at `c9a21a12`):**

| Class (`--suite ts2py-codec`) | runtime-py before | runtime-py now = Node |
|---|---|---|
| `yaml11-breaks`: U+0085, U+2028 or U+2029 in a quoted or plain scalar | read as a YAML 1.1 line break: the spaces around it folded (`"x \u2028 y"` read `x\u2028y`), a plain scalar holding one refused (`ScannerError`); 75 fuzz inputs | kept, with the spaces around it; all 75 read as Node reads them. One consequence, Node's since #120 and now runtime-py's: PyYAML writes `x\u2028y` in a hand-written key's value, `links` or `keywords` as `'x\u2028  y'` (its continuation indent), which now reads back `x\u2028  y` — two spaces gained on the first rewrite, stable after (pinned in `test_factcodec.py`). A `description` cannot be saved with one (#155), and a hand-edited one is read with the character as one space either way |
| `pyyaml-refuses`: a raw non-printable character (`a: \x07`), a multi-line single-quoted scalar continued at column 0 by a `---` or `...` marker line (PyYAML: `found unexpected document separator`) | `malformed fact file <name>: unacceptable character #x0007 ...` / `ScannerError`; 23 fuzz inputs, all non-printable (the marker shape is pinned by a classifier probe) | read; all 23 as Node reads them |

**Each class is decided by counterfactual (J86-6, the J86-R review's finding 4).** An input is in a
class only when undoing that class's one cause makes `before` and Node read it alike: every
non-printable character replaced (`pyyaml-refuses`), every column-0 marker line inside the
frontmatter indented one space, which Node must read exactly as before (`pyyaml-refuses`), every
U+0085, U+2028 and U+2029 replaced (`yaml11-breaks`). Until J86-6 any PyYAML refusal Node read was
`pyyaml-refuses` and any value difference in a text holding one of the three characters was
`yaml11-breaks`; the counts moved from 71/27 to 75/23 because four plain scalars that PyYAML
refused only because of a U+0085 or U+2028 are now filed under the cause. A difference with any
other cause is outside the ruling and red: with one fuzz input added whose key is past PyYAML's
1,024-character simple-key limit, the J86-5 classifier passed it as `pyyaml-refuses` (`PASS: 227
cases`) and this one fails it (`fuzz/py=before/outside-the-315-ruling`, `FAIL: 228 cases, 1
failures`). The classifier is pinned on six probes (`ruled-class/classifier-probes`), two of them
third shapes that must stay outside. The marker counterfactual also admits a double-quoted
scalar continued by a column-0 marker (`k: "x\n--- y"`: Node reads `x --- y`, PyYAML refuses): the
same scanner cause as the single-quoted shape the ruling names, so it is read under that ruling. An
input refused for two ruled causes at once (say a raw BEL and a U+0085) falls in neither class and
turns the suite red; no current input has that shape, and the red is a false alarm, never a mask.

Every other answer is unchanged, and the suite holds that: `py=before/outside-the-315-ruling`
(every input whose parse or store round trip moved and is in neither class) is `[]` on the fuzz
(2,700 inputs), the 40 previous-release files and the 802 real-store files on this machine, and
`fuzz/format/py=before` (the 1,200 fuzz facts written by both) is `[]`: no write changed. On
scratch copies of the 802 real files, 6 reads and 0 writes took the PyYAML fallback. The two
classes that stay `KNOWN` (ruled) between runtime-py and Node: `node-refuses` (python reads it
through the fallback, unchanged) and `non-text-key` (no observable effect: both stores drop the
key, and `non-text-key/rt-store/py=node` compares the store round trip unruled, `[]`).
`test_storage_recall_index.py` now holds libyaml's sentence property on `_pyyaml_load` and pins
`a: \x07` as read.

**Not routed through the generated codec (J86-3):** `hookadapter._parse_native_fact` (the native
mirror, #228), `skillfile.parse_skill` and `memory/divergence.parse_fact` keep `yaml.safe_load`.
Each is pinned by its own ruling (`--suite hooks`, `--suite skill-file`); generated-first would
move the two `RULED_315` classes for them too, which is not byte-neutral. **PyYAML stays a
dependency** (`pyyaml>=6.0`): the fact codec's fallback, those three readers, and `contract`,
`profile`, `critique`, `evalrun`, `criticreplay` and `memory/layers` (`config.yaml`) all use it.

**Cost, measured (J86-3, macOS arm64, CPython 3.12.13, PyYAML 6.0.3 with libyaml).** Over the
684 frontmatters of the real stores on this machine, best of 3: generated-first
`load_frontmatter` 830 µs each, the generated `parse_frontmatter` alone 741 µs, the pre-#315 path
(libyaml) 21 µs, pure `yaml.safe_load` 181 µs. `MemoryStore._facts()` over a scratch copy of the
repo store (91 facts): 82 ms against 4.6 ms with the fallback forced. The JS-semantics runtime
(`_js_get`, `_js_strict_eq`, UTF-16 helpers) is the cost; ts2py was out of scope for this unit,
and the number is #316's to budget (`docs/roadmap-1.0.0.md`, #315).

**Superseded by J86-5 (f849c664).** Most of that cost was one quadratic: every `s[i]` and
`s.length` on a non-ASCII string rebuilt the string's UTF-16 view. With exact runtime fast paths
(each checks its own operand types and falls back to the general path otherwise) and a text-keyed
read cache in `factcodec`, a first frontmatter parse costs **145 µs** (517 files, against 21 µs on
libyaml). Every hook, the memory CLI, `memory_recall`, and `memory_save` on a long-running server
are within 20% of pre-#315 at the median (n=7). Three first-read-of-a-store paths are still over,
paid once per process: the first `memory_save` in a process (+16 ms), and the hot and cold index
builds from nothing (+17 ms and +10 ms). Accepted for #315. The remedy is type-directed lowering in
ts2py, carried into #316, with the perf gate re-measured at #317. The full table is in
`docs/roadmap-1.0.0.md`, #315.

### J103-B1: the PyYAML fallback dropped (owner ruling R5, 2026-12-11)

WAS (since #315): `memory/factcodec.py` read a frontmatter with the generated codec and, where the
codec refused, with `yaml.safe_load` (libyaml first, the pure loader's sentence; `_pyyaml_load`);
it wrote with the generated `format_fact` and, where that refused, with `yaml.safe_dump`
(`_pyyaml_fact_text`). The native mirror (`hookadapter._mirror_frontmatter`, the `[[rebound]]`
of `parse_frontmatter`, row 11) and the hot index's native read (`parseNative`, adapter 63, onto
`divergence.parse_fact`) read with PyYAML alone.

NOW: `load_frontmatter` is the codec (cached); a refusal raises its `FactParseError`.
`fact_text` is the codec over the Python values a fact holds; a value it refuses raises its
`YamlEmitError` (a collection held twice, an array-index key, a set, tuple, bytes, an `IntEnum`).
The mirror reads with `parseFrontmatterCodec` on both runtimes (`hookadapter.ts`), and
`storage/nativefact.ts` is compiled (adapter 63 retired; `nativefact.ts` joins the compile set).
Adapters 69 (`formatFact`) and 71 (`parseFrontmatter`) stay: the Python-value conversion, the
cache, and (until J103-B5) the hold below. Every refusal sentence is one the codec already wrote;
none is new.

**The one hold: `!!set` (BLOCKED-ON-OWNER Q4 when B1 was planned; ruled Node's answer since, and
REMOVED by J103-B5, see the next section).** `factcodec.set_hold(text)` rewrites a `!!set` value (flow `!!set {...}` or a
block of `? x` lines, after `key:` or `- `) to a plain `x` and answers True only when the codec then
reads the text; only then is the original read with PyYAML (`_set_hold_load`), as before, and the
mirror rebinds `parse_frontmatter_codec` for the same shape only (a `[[rebound]]` row that names
J103-B5). So the four `J100-1` store cases stay byte-identical and unruled. `test_factcodec.py`
holds that the hold catches nothing else: a `!!set` beside any other shape the codec refuses (an
anchor, a flow mapping, another tag, a nested flow sequence, `a: b` in a plain value, an integer
key) or a set holding a mapping is refused by the codec, with its `FactParseError`.

**Moved, measured.** The sweep (82 parse inputs and the store, native and mirror cases, 702 calls
a side) on 5dd8f340 and on this tree: runtime-py moved 429 answers, all in R5's rows (F1 257,
F3 101, `!!set` with an F1 or F3 shape 70, and one `!!set` hash-order artefact of the sweep
itself), Node moved 0; Python and Node then differ on 95 (`!!set` 86, and 9 controls that differed
before). The migration rows are 180-193 (`docs/python-1.0.0-migration.md`).

**Cost, measured** (CPython 3.12.13, Node v26.13.0, best of 7 interleaved, a 1,000-fact store, the
tree before J103-B1 against this one): the store's load (`list_facts` in a fresh process) 112.35 ms
before, 106.42 ms after on pure Python (Node 35.50 / 34.74); `recall` 4.66 / 4.58 ms (Node 4.62 /
4.44); the SessionStart hook, end to end, 538.89 / 535.95 ms (Node 112.19 / 109.96).
`python -X importtime -c "import bantamkit.memory"`: 103.3 ms before, 100.3 ms after (best of 7);
`yaml` is still imported, by the config reader and the other PyYAML users this unit leaves alone.

**A finding, not fixed here:** the codec WRITES shapes it cannot read back: an empty mapping `{}`,
a list or mapping inside a list, and a block sequence inside a nested mapping. Over the 1,500-fact
write fuzz of `test_factcodec.py`, 301 written facts are refused when read back, on both runtimes
(PyYAML masked it on Python until now).

### J103-B2: the grants config by the generated reader; `~other` refused (owner ruling R5, 2026-12-11)

WAS (J89-5b): `_generated/layers.py` reached `firstTokenTab` and `parseConfigDocument` through two
adapters (106, 107) that ran `yaml.safe_load`, so runtime-py read `config.yaml` with PyYAML and
Node with `grantconfig.ts`'s reduced reader: 48 documents were RULED different (`RULED: config
outside the reader's language — <document>`, an outcome-bit companion each, a literal per side), and
the scanner diagnostics after the shared prefix were a ruling of their own. The pin's `~<another
user>` was ruled too (`RULED: ~someone-else needs a passwd lookup Node does not have`): the
`pyExpanduser` adapter was `Path.expanduser()`, which asks passwd (`~root/mem` ->
`/var/root/mem`), where Node raises CPython's unknown-user `RuntimeError`.

NOW: `runtime-ts/src/memory/grantconfig.ts` is compiled in the G1-G4 call beside layers.ts
(`_generated/grantconfig.py`; the regenerate command above, `--suite ts2py`'s compile set and
`test_ts2py_fresh.py` name it); adapters 106 and 107 and their Python halves are retired, and the
module's one import outside the call, `resolveImplicitTag`, is a row onto the compiled codec. The
`pyExpanduser` adapter refuses `~<another user>` with `RuntimeError: Could not determine home
directory.` (CPython's own sentence, which Node already raised); `~` and `~<the current user>`
expand as before. No ts2py rule was added. Three TypeScript rewrites, Node's answers unchanged
except where noted: `trimEnd() === '---'` as `/^---\s*$/`; the key class `[^\s#:'"[\]{}&*!]` with
JS's `\s` spelled out (`\x0b`, `\x0c` for `\v`, `\f`); and the flow sequence read in ONE pass
(one quote scan over the outermost body, a forward comma pointer, index trimming) instead of by
recursing into a nested one and re-splitting each level. The recursion ran out of CPython's limit
in the generated Python at 1,000 levels and was quadratic in the depth (minutes for 20,000 in pure
Python; now 3.6 ms at 1,000, 67.5 ms at 20,000, 664.7 ms at 200,000). Old against new `grantconfig.js`
on Node: 763,330 calls (`parseConfigDocument` and `firstTokenTab` over the sweep corpus, 80,000
random documents, deep and wide nestings, and 600,000 fuzzed flow values), equal but 3: documents
20,000 deep, where the old reader overflowed Node's stack (from 4,442 levels in one probe) and the
new one refuses by name.

**Node moved on two answers (npm entries 75, 76).** A raw NUL in a grant (`extra_stores:
[g\0]`) reached `pyResolve` on both runtimes once Python read it with the compiled reader, and each
raised its OS layer's own error out of `load_grants` (Node `OSError: [Errno 0]
ERR_INVALID_ARG_VALUE ...`, Python `ValueError: lstat: embedded null character in path`): J89-5d's
ruling (a crash is a bug) was in Python's PyYAML adapter only. layers.ts now refuses a list holding
such a string, `extra_stores must be a list of paths`, J89-5d's sentence, on both. And a flow
sequence deep enough to overflow Node's stack is `a nested sequence is outside this reader`, where it
was `invalid memory config <path>: Maximum call stack size exceeded`.

**Pins.** `--suite recall-strings`: the 48 family documents are `J103-B2 config family, one reader:
<document>`, compared, with `LITERAL: J103-B2 python|node: load_grants over the config family,
every answer` (the family table keeps Python's PyYAML answer as a record column); the scanner case
is `J103-B2 a config outside the reader's language: both give the reader's reason` with its literal;
F19 is `J103-B2 ~someone-else: both refuse with the unknown-user RuntimeError (F19)` and `J103-B2
BANTAMKIT_MEMORY_DIR=~someone-else: both refuse the pin (F19)` over `~root/mem`, `~root`,
`~nobody-here/mem`, `~daemon/x`, each with a literal (`layers_ref.py`'s `expanduser` op now runs the
pin's expansion, the adapter). The suite went from 268 cases, 50 ruled-different, to 224 cases, 0
ruled-different. Red on the starting tree (8e8b7869; the new suite and tests in a scratch rsync
mirror): 53 suite failures and 13 of the new `test_memory_layers.py` nodes.

**Moved, measured (sweep).** 1,633 calls a side: the 28 config documents of the battery, the 48 of
the family, the scanner case, the 9 of #158, 33 hostile extras (CRLF, Unicode spaces in keys and
after `---`, a 200,000-character key, 10,000 comment lines, 5,000 items, 5,000 and 20,000 deep),
1,500 seeded fuzz documents (each through `load_grants`, the first 300 and all named ones also
through `Memory.layered(start).recall`), and 15 pins (`discover_project_store` and a layered
recall). On 8e8b7869 against this tree: Python moved on 881 (family 48, scanner 1, extras 15, fuzz
814, pins 3), Node on 2 (the NUL grant, the 20,000-deep sequence); Python and Node differed on 881
before and on 0 after. The migration rows are 194-197 (`docs/python-1.0.0-migration.md`).

**What a user sees** (measured on both trees and both runtimes, a project whose config is
`extra_stores: &a [g]`): the MCP server refuses to start (exit 1, `bantamkit-mcp: invalid memory
config <path>: extra_stores must be a list of paths` on stderr), as Node did; 0.40 Python started
and served the grant. The hooks are QUIET: SessionStart injects the project index without the
grant, UserPromptSubmit injects nothing at all (not even the project's own facts), the status
line says nothing, and only the hook log (`~/.bantamkit/hooks/hook-log.jsonl`) records the
sentence (a `warn` on SessionStart, an `error` on UserPromptSubmit). That was already Node's
behaviour; Python now has it too. Not changed here (a new warning would be a new surface on both
runtimes): reported as a question.

**Cost, measured** (CPython 3.12.13, Node v26.13.0, best of 7 interleaved, one process per tree
per round; a 100-fact project store granted ten 20-fact stores by a 10-entry `config.yaml`;
8e8b7869 against this tree): `load_grants` 512.3 / 515.4 us pure (Node 209.5 / 208.6 us);
`Memory.layered` 1.40 / 1.33 ms (Node 1.83 / 1.99 ms); a layered `recall` 7.54 / 7.63 ms (Node
8.86 / 8.77 ms); `import bantamkit.memory` in that process 92.8 / 95.7 ms (Node 18.4 / 18.3 ms). The
compiled build's figures are in J103-B2's report (after only; the compiled gate's `--keep` tree).

### J103-B3: `VALID_TYPES` and a non-scalar `name` (J102-C row 12, J102-A F5)

**C12, `VALID_TYPES`.** WAS: `memory/store.py` re-exported the generated constant as
`set(_g.VALID_TYPES)`, a mutable set iterated in string-hash order (measured: `reference, feedback,
user, project` under `PYTHONHASHSEED=0`, `user, feedback, reference, project` under 12345), where
Node exports the sorted readonly array `['feedback', 'project', 'reference', 'user']`. Nothing in the
tree mutated it or used a set operation (the memory CLI takes `sorted(VALID_TYPES)`); `g3_ref.py`
compared it sorted, which hid the order. NOW: `tuple(_g.VALID_TYPES)`, the generated value as it is;
Python moved, Node did not (migration row 198). Pinned in `--suite store`: `J103-B3 VALID_TYPES in
iteration order, PYTHONHASHSEED=<0, 12345>` side to side, with a python literal (`['tuple', [...]]`)
per seed and a node literal.

**F5, a `name` that is a list or a mapping.** WAS RULED (`tools/conformance/suites/store.mjs`,
`ruling: a sequence where a name should be`, the one ruled scenario left in that list): both
runtimes READ the file and interpolated the collection into the index line, the token text, `lint`'s
rename advice and the file path, Python as `['a', 'b']` / `{'a': 1}` (the `parse_frontmatter`
adapter, `factcodec.held_meta`, carried a collection in a text field opaque so `str()` was Python's)
and JS as `a,b` / `[object Object]`. NOW: `store.ts` `readFact` refuses a `name` that is not `null`,
a string or a `PyScalar`, after the required-key and `type` checks, with `malformed fact file <file>:
name is not a scalar` (one source; `_generated/store.py` regenerated); `held_meta` no longer makes a
READ `name` opaque (a `name` on its way to a write still is), so the generated check sees the list or
mapping as Node does. Both runtimes moved (migration row 199, npm entry 77). The file is then
treated as every malformed fact file is, measured on both: `list_facts`, `lint`, `compact`,
`recall` and `lookup` raise the sentence, the `list` / `lint` CLI exit 1 with it, and
`readable_facts`, `save` (`skipped`), the recall tool's closing paragraph and the hot index
(`skipped`, keyed by the file) skip it and name it. A flow mapping (`name: {a: 1}`) and a nested
flow list were already refused by the codec, in its own sentence, and still are. Pinned: the ruled
scenario became four compared ones, `J103-B3 a name that is <a block list | a flow list | an empty
flow list | a block mapping>: the file is malformed on both sides` (answer and tree, beside a
readable fact: index text, recall, lookup, a save past the file, index text), and `LITERAL: J103-B3
<python | node>: a name that is … is refused as not a scalar` over three shapes. `--suite store` went
from 443 cases, 6 ruled-different (57a43f5d) to 460 cases, 5 ruled-different, 0 failures.

**Red proof** (the new `store.mjs` and `test_memory.py` in a scratch rsync mirror of 57a43f5d, built
as that tree): `--suite store` 18 failures, every one a `J103-B3` case (the 8 scenario cases, the 6
name literals, the 2 seed cases and the 2 python seed literals; the node literal passes, as Node did
not move on C12); `test_memory.py` 5 of the 6 new nodes failed (the scalar-name control passed).

**Moved, measured (sweep).** 1,324 calls a side (every synthetic `--suite store` scenario, `name:`
in 17 shapes alone, beside a readable fact and without `type`, through the store's public calls, the
hot index and the `list` / `lint` CLI, and `VALID_TYPES` under three seeds), 57a43f5d against this
tree: Python moved on 84 (C12 3, F5 81), Node on 81 (F5) and on one hot-index `refresh` result
(`patched` / `rebuilt` over a store with no `facts/` directory) that also changes between three runs
of the base tree alone, a timing flake. Python and Node differed on 93 calls before and 18 after:
the type name of `VALID_TYPES` (`tuple` / `array`) and 17 calls where the sweep's two drivers spell
the same answer differently (an OSError subclass name, a traceback, a sort of non-ASCII names).

**Cost, measured** (CPython 3.12.13, Node v26.13.0, best of 7 interleaved, one process per tree per
round; a 1,000-fact store; 57a43f5d against this tree): load (`MemoryStore(...).list_facts()`)
84.21 / 83.82 ms pure (Node 27.35 / 27.29 ms); a `save` into it 120.54 / 118.41 ms pure (Node
70.19 / 67.94 ms). The compiled build's figures are in J103-B3's report.

### J103-B5: a `!!set` value is refused on both runtimes (J102-A U4, owner ruling Q4)

WAS (J103-B1's named hold, BLOCKED-ON-OWNER Q4 when B1 landed): a frontmatter the codec refused
ONLY for its `!!set` values (`key: !!set {a}`, `- !!set {...}`, or `key: !!set` over `? x` lines)
was read with PyYAML (`factcodec.set_hold` / `_set_hold_load`), and the SessionStart mirror rebound
`_generated.parse_frontmatter_codec` (a `[[rebound]]` row) for the same shape, so Python kept
0.40.x's answer: a `description` printed as `{'a'}`, an extra key read, `keywords` refused by the
store's check, and `links` raising `TypeError: 'set' object is not iterable` out of recall, save and
`index_text` (the #120 regression since G3 85c59588). Node refused the file by the `!` indicator.

NOW (owner ruling Q4, 2026-12-11: Node's answer): the hold, its two patterns, the mirror's
rebinding and the `[[rebound]] parse_frontmatter_codec` row are deleted (`_generated/hookadapter.py`
regenerated: the mirror calls the codec adapter directly). A `!!set` value anywhere in a fact file
is the codec's refusal on both runtimes, `"!" starts a tag — YAML this codec does not implement, so
it is refused rather than read as plain text: "<value>"`, with every reader B1 moved: the store
(recall raises, save skips and names the file, `index_text` raises), the hot index over native
facts (skipped by file) and the native mirror (skipped as `frontmatter`). The `links` `TypeError`
regression is CLOSED. No sentence is new. `factcodec.safe_load` stays for the agent library's own
YAML (`divergence`); nothing reads a fact file with PyYAML. Migration row 200; no npm entry (Node
did not move).

**Red proof**: the new `store.mjs` and `test_factcodec.py` in a scratch rsync mirror of b567317b
(the hold's tree): `--suite store` 8 failures, all `J103-B5` cases (the four side-to-side and the
four python literals; the node literals pass); `test_factcodec.py -k set_value` 12 failed.

**Moved, measured (sweep).** The J103-B1 sweep with every YAML tag (`!!set`, `!!omap`, `!!pairs`,
`!!binary`, `!!timestamp`, `!!python/...`, `!x`, a verbatim tag, `!!str`) on every frontmatter key,
as a `links` item and nested under `metadata`, and `!!set` beside each J103-B1 construct: 2,950
calls a side (276 parse inputs, 237 stores, 16 native and 17 mirror cases). Against b567317b Python
moved on 617, every one a `!!set` document (`!!set` alone 518, beside a control 66, beside a
J103-B1 construct the codec reads 33), and Node on none; Python and Node differed on 626 calls
before and 9 after (the 9 controls that differed before J103-B1: an empty or comment-only
frontmatter, the pinned description-list ruling). No other tag moved.

**Cost, measured** (CPython 3.12.13, Node v26.13.0, best of 7 interleaved, a 1,000-fact store,
b567317b against this tree): load 103.69 / 103.33 ms pure (Node 33.04 / 33.14), `recall` 4.33 /
4.44 ms (Node 4.12 / 4.21), the SessionStart hook 481.96 / 487.87 ms (Node 102.56 / 105.66); in a
second run, load 82.04 / 82.43 ms and a `save` 116.53 / 116.34 ms (Node 65.78 / 66.58). Flat. The
compiled build's figures are in J103-B5's report.

### J103-B6: the codec reads back what it writes (driver decision 2026-12-11)

WAS (J103-B1 measured it: 301 of 1,500 fuzz facts written and then refused): the fact codec wrote,
on both runtimes, shapes its own reader refused. (1) A value written on a line of its own that ENDS
in `---` (`description: a subject---`, a link or keyword `link---`): the reader split the file with
`text.split("---\n", 2)`, so that line's end closed the frontmatter; a save of such a description
left a file every later read refused (`malformed fact file <name>.md: 'type'`), and a link or
keyword read back without its `---`. (2) In a hand-written key (`Fact.extra`), everything
`safeDumpMapping` writes past the #120 language: a block list under a nested key, a mapping two
levels down, a list or mapping inside a list, `- []`, a nested multi-line or wrapped scalar, and a
key outside `[A-Za-z_][A-Za-z0-9_-]*` (quoted `'True':`, `a b:`, `ключ:`, `-x:`, `? key` / `: value`).
A save updating a hand-written fact rewrites `metadata:\n  tags: [a, b]` as `  tags:\n  - a\n  - b`,
so the updated fact dropped out of the store. Row 417's "round-trip asymmetry, registered, not
widened" was that, and since J103-B1 runtime-py refused it too.

NOW: `splitFactText` (`factfile.ts`) closes the frontmatter at a line that is `---` alone, and falls
back to the old split when there is none, so no file that split before splits differently; the
store's `readFact`, `parseFactText` and the hot index's `frontOf` use it (the native readers,
`nativefact.ts` and the hook's mirror, keep `pySplit`: their files are not written by this codec).
`parseFrontmatter` reads, in a key the store does not own, every block shape the writer emits, as
PyYAML reads it: an indented block is cut out, outdented and read as a document of its own; a `- `
item, a `? ` key and a `: ` value may open a compact collection; a key is the plain pattern, a quoted
scalar, a plain scalar PyYAML constructs (not `<<`, `=`) or a `? ` complex key. A key the store owns
(`OWNED_KEYS`) keeps the #120 language, and so does the skill file (`parseFrontmatterFlat`, the
reader as it stood, adapter row `parse_frontmatter_flat`). #212's normalisation walks every depth
(`wellFormedValue`), as `store.well_formed_frontmatter` always did on Python; Node normalised top-level
values and top-level list items only. No sentence is new.

**Stopped, for the owner** (all three closed by driver decision in J103-BX, below: the writer now refuses each, and a list or mapping in `description` / `type` is malformed on read). (a) `{}`: #120's ruling (2026-10-15, FINAL) names "an empty flow
mapping" among the shapes refused by name, and no other form the writer could emit reads back as an
empty mapping; both still write it and refuse it (`--suite codec`: `J103-B6 {} (ruled #120): …`).
(b) A list or mapping inside a key the store owns (`links: [[a]]`, `description:\n  a: b`): reading
it is easy, but the store renders those values as text, where JS's `String` (`a,b`) and Python's
`str` (`['a', 'b']`) part; no ruling covers that (the description-list control is the one pinned
case). Reachable only programmatically (`MemoryStore.save` / `Fact` with a non-string link; MCP
validates `listStr`). (c) An array-index key at the ROOT (`'7': x`, written by both): a JS object
lists it first, so Node's `extra` order would leave Python's; the writer already refuses one in a
nested mapping (row 417), and the same refusal at the root is a writer change for the owner.

**Red proof**: the new cases in a scratch rsync mirror of bca24f9e (the refs' `split_fact_text`
replaced by that tree's `text.split("---\n", 2)`): `--suite codec` 22 failures (16 per-side
read-back cases, the nested-surrogate pair, 4 property tallies), `--suite store` 4 (the J103-B6
per-side literals; the side-to-side scenarios agree there, both refusing), `--suite hooks` 2 (the
keeper literal, reference and port).

**Moved, measured (sweep).** J103-B1's sweep plus rows for every class above (nested, list, key,
dash, `{}`), a write-then-read arm and five real saves: 3,526 calls a side. Against bca24f9e Python
moved on 343 and Node on the same 343: 340 in the J103-B6 rows (key 139, nested 144, list 23, dash
34) and 3 of J103-B1's F1 row (the native "keeper" shape, a list two levels down: read by the native
reader and mirrored by the hook, where both skipped it). The write half moved on none. Python and
Node differ on 9 calls before and after (the 9 controls). A differential of the reader alone over
21,500 frontmatters (1,500 written by the fuzz, 20,000 random line soups): of the 3,110 bca24f9e
reads, none reads differently except 12 nested lone surrogates now U+FFFD; 1,686 it refused now
read; `parseFrontmatterFlat` answers as bca24f9e's `parseFrontmatter` on all 21,500.

**Cost, measured** (CPython 3.12.13, Node v26.13.0, best of 7 interleaved, a 1,000-fact store,
bca24f9e against this tree, pure Python): load 104.76 / 112.75 ms (Node 33.53 / 34.49), `recall`
4.34 / 4.44 ms (Node 4.34 / 4.25), the SessionStart hook 613.32 / 502.27 ms (Node 104.67 / 105.40);
in a second run, load 79.75 / 86.64 ms and a `save` 113.19 / 110.86 ms (Node 25.35 / 25.04 and
65.36 / 64.64). Python's load is about 8% slower: each key now asks whether the store owns it and
reads its value through one more call. The compiled build's figures are in J103-B6's report.

### J103-B7: a refused grants config is said out loud (owner ruling 2026-12-12)

The question J103-B2 raised ("when a grants config is refused, the server exits 1 and the hooks
stay silent: add a user-visible warning?"), ruled **yes**. WAS, measured at 35235543 on both
runtimes (scratch HOME, `extra_stores: ../grant`): the server exited 1 with `bantamkit-mcp: invalid
memory config <path>: extra_stores must be a list of paths` on stderr (it names the file);
`SessionStart` injected the project index and logged `warn: "queries: <sentence>"`;
`UserPromptSubmit` printed nothing and logged an `error` record; `PreToolUse`, `PostToolUse`,
`PreCompact` and `PostCompact` were unaffected; `Stop` logged `dream-failed`; `--statusline`
(`bantamkit Unknown ⚪ · event log off`) and the memory CLI (project store only) never read the
config; `bantamkit_status` was unreachable (no server). The two runtimes agreed throughout.

NOW, one sentence, `grantsRefusedNotice` (`layers.ts`, generated: `_generated/layers.py`), over the
reader's own refusal (`grantsRefusal`, which asks `loadGrants` and returns its
`MemoryValidationError` sentence). The hook (`hookadapter.ts`, generated) says it through
`systemMessage`, Claude Code's user channel, on `SessionStart` always and on `UserPromptSubmit` once
per session (the session ledger's `grantsNotice`); a refusal is the grants config's exactly when the
reader, asked again for the store the cwd binds, gives the sentence `Memory.layered` raised, so a
refused pin keeps its old path. `bantamkit_status` (`status.ts` and `mcpserver.py`, hand-written on
both sides as before) appends a sixth, on-demand condition `memory-grants-refused` in the same
sentence (`docs/status.md`, *Amendment J103-B7*). Fail-closed is kept: the prompt arm still recalls
nothing (`loadGrants`' docstring: a wrong grant is "a mistake to surface at construction, not
silently drop"; the server refuses to start; `docs/hooks.md` already refused to downgrade a refused
pin to the walk). Both runtimes moved together; no ruling.

**Pins.** `--suite hooks` `grants-refused: <reason>` over 17 refusal reasons (every sentence the
reader has: not a file, EACCES, not UTF-8, a tab, a tag, a second document, a null item, a nested
sequence, an unterminated flow sequence or quoted scalar, a flow mapping, trailing content, not a
mapping, not a list, a NUL grant, a missing grant, a grant that is a file) and a valid control: four
hook calls (a prompt, the same prompt, a session start, a prompt in it) whose stdout bytes are
compared side to side, and a literal per side of every channel, notice and log record.
`test_hookadapter.py` and `test_status_surface.py` (`grants`), `server.test.mjs` (`a grants config
refused after startup …`). **Red proof**, a scratch rsync mirror with the seven source files of
35235543 and the new tests: `--suite hooks` 34 failures (the 17 per-side literal pairs; the
side-to-side cases agree there, both silent), pytest 2 failed (the 2 controls pass), node 1 failed.

**Moved, measured (sweep, scratch `j103-b7/sweep/sweep.mjs`).** Every surface a grants config
reaches (the ten hook calls of a session: SessionStart, a prompt twice, a short prompt, PreToolUse,
PostToolUse twice, PreCompact, PostCompact, Stop; `--statusline`; the server start; the memory CLI
`list`; `bantamkit_status` after the config is put in place under a running server) over 22 configs
(no config, two valid ones, the 18 refusals, and a refused `BANTAMKIT_MEMORY_DIR` pin as the
control): 614 calls. Against 35235543 both runtimes moved on the same calls, all in the refused
rows: SessionStart and the two prompts (stdout, or the log record) and the status report; nothing
else, the pin control included. Python and Node answer the same on all 307 pairs before and after
(the hook-log byte count masked in the status text). The final counts are in J103-B7's report.

**Cost, measured** (CPython 3.12.13, Node v26.13.0, a 20-fact project store and a valid config of
two grants, one hook process per call end to end, best of 7 interleaved, 35235543 against this
tree): pure Python SessionStart 415.13 / 400.96 ms, UserPromptSubmit 384.04 / 382.83 ms; Node
89.29 / 97.04 and 60.87 / 62.27 ms, then in three reruns 96.02 / 101.98, 100.32 / 100.70 and (order
reversed) 93.58 / 92.92 ms for SessionStart: noise. A valid config costs nothing new: the notice is
computed only in the `catch` of a binding that already failed. The compiled build's figures are in
J103-B7's report.

### J103-BX: J103-BR's findings closed (driver decisions 2026-12-12)

J103-BR reviewed job B (J103-B1..B7) and found two defects in job B's own work (M1, M2), one class
the grants reader misread (M3), and minors (m1-m7), plus two older defects (`links: 5`, Node's
`FactParseError` name). Each landed with its own commit, a red proof in a scratch rsync mirror of
a325bb80 (the tree before J103-BX) and, where an answer moves, a CHANGELOG entry and a migration row.

**M1: a `description` or `type` that is a list or a mapping** (migration row 204, npm 81). WAS: read
by both and rendered by each runtime's own `str()` / `String()` (`['a', 'b']` against `a,b`;
`{'a': 'b'}` against `[object Object]`), and `type: [project]` failed Python's `lint` and passed
Node's. NOW `readFact` (`store.ts`) refuses them as J103-B3 refused a non-scalar `name`:
`malformed fact file <file>: description is not a scalar` / `type is not a scalar` (the memory-keeper
`metadata.type` the store falls back to as well). The Python adapter `factcodec.held_meta` wrapped
those collections as `_Opaque` text, so the check passed there; on read it no longer wraps
`name`/`description`/`type` (`_REFUSED_IF_COLLECTION`) nor `metadata.type`. `status`, `outcome`,
`created`, `last_recalled` holding a list are untouched (outside the rows: a `created` list still
renders `['a']` on Python and `a` on Node, as before). **`links: 5`** (older than job B, both
runtimes): `TypeError: 'int' object is not iterable` out of every read and `save`; NOW a truthy
`PyScalar` (a number, `true`) is `malformed fact file <file>: links is not a list`, a falsy one is
still `[]`, a string still reads as its characters (`list()`), as 0.40.

**m1: the writer refuses what the reader refuses** (row 205, npm 82). `formatFact` checks every
entry before emitting (`refuseUnreadable`, an explicit stack): `{}` at any depth (`cannot emit
<path>: an empty mapping is written as {}, which does not read back`), a list or mapping inside a
key the store owns, or a collection as `name` / `description` / `type` (`cannot emit <path>: a list
or mapping inside a key the store owns does not read back`), and a root key that is an array index
(`cannot emit key <k>: an array-index key is listed first by Object.entries, so the mapping no longer
holds its own order`). `YamlEmitError`, as the emitter's other refusals. `[]` is still written.

**m3: a frontmatter line ending in `---` before body text reads again** (row 201 amended). WAS
read before J103-B6 (the old `split("---\n", 2)` closed at that line's end) and refused since.
`splitFactText` keeps the first `---\n` after the opening; when it differs from the line-start split,
the line-start front does not parse and the old one does, the old split is returned. Every file that
read at bca24f9e reads again.

**m5: the store-load cost J103-B6 added is closed.** `readMapping` reads a same-line value through
`readSameLine` (no `readValue` call frame for the common `key: value` line), and the owned-key test
runs only for a value on the following lines (`deep` is computed lazily), `extraOf` once per fact.
Measured, pure Python, 1,000 facts, best of 7 interleaved, one process per tree: load bca24f9e
104.44 ms, a325bb80 112.09 ms, this tree 104.38 ms (Node 34.12 / 35.17 / 34.05); `parse_frontmatter`
per typical fact 46.46-46.72 us (bca24f9e) against 46.86-46.97 us (was 54.46). The compiled rows
are in J103-BX's report.

**M3: the grants reader refuses what it misread** (row 207, npm 84). `grantconfig.ts`: `unquote`
accepts only `\\`, `\"`, `\/` and a backslash before a blank, and refuses any other escape in one new
sentence, `a double-quoted escape other than \\, \", \/ and a backslash before a blank is outside
this reader` (it was kept as written: `"a\tb"` granted a directory named `a\tb`); `scanScalar`
refuses a value or item opening with `!`, `&` or `*` (`a tag, an anchor, an alias or a second
document is outside this reader`, the existing sentence; this also refuses `base: &x a` under a key
the reader otherwise ignores) and an item that is `-` or opens with `- ` (`a nested sequence is
outside this reader`); a block item is `-` followed by spaces or the line end only, so `-` + U+00A0
is not an item (`line <n> is not a root "key: value" mapping entry`). The two comments that said the
reader refused these were false; they now say what it does.

**M2: reply-native beside the notice** (row 206, npm 83). `userPromptSubmit`'s refused-config branch
emits the reply-native `additionalContext` (when this prompt produced one) beside the
`systemMessage`, so the ledger never records as sent what was not printed. **Residual, not named:**
an error that is NOT a grants refusal is rethrown after the ledger recorded reply-native as sent, as
before J103-BX.

**m6: the status condition from one source.** `grantsCondition(projectStore)` (`layers.ts`,
generated into `_generated/layers.py`) maps the bound project store to `{key, sentence}` or null;
`status.ts` and `mcpserver.py` keep only the binding access. `--suite recall-strings` compares it
side by side for every config of the family, bound on a valid config that is then replaced
(`J103-BX the status condition …`), with a literal per side.

**m2, m4.** `divergence.parse_fact` reads through `split_fact_text` and `load_frontmatter` (row 208);
`native.py`'s docstring names `parseNative` compiled into `_generated/nativefact.py`.

**m7: no change, recorded.** The widened fact reader accepts a plain simple key of 1,100 characters,
which PyYAML refuses (its simple-key limit is 1,024); no other reading of such a key exists, so the
codec's answer is kept (`fuzz/hostile.py`, J103-BR: every other hostile document PyYAML refuses is
refused).

**`FactParseError`'s name** (npm 80). `override name = 'FactParseError'` (`factfile.ts`): Node's
`String(e)` began `Error: `; the generated Python class's `name` attribute moved alike.

### Pricing and the job budget (#316 G1, J87-3)

Since J87-3 `bantamkit.pricing` and `bantamkit.jobbudget` run code compiled from
`runtime-ts/src/pricing.ts` and `jobbudget.ts`: `_generated/pricing.py` (340 lines) and
`_generated/jobbudget.py` (179), from one ts2py call. The hand-written `pricing.py` (411 lines)
and `jobbudget.py` (167) are retired; what is left under those names is a shim (pricing 159
lines, most of it the module's rationale docstring, which `pricing.ts` points readers to;
jobbudget 61). `tools/conformance/ref/pricing_ref.py` and `jobbudget_ref.py` import those shims,
so `--suite pricing` (84 cases) and `--suite jobbudget` (1,149) now compare the generated code
with Node.

**What the shims keep (Python-only conveniences).** `TOKEN_CLASSES` and `DIMENSIONS` stay tuples
(the generated modules hold lists, as the TypeScript does). `load_price_table(path=None)` maps
`None` to the default path and anything else to `str(path)`, so a `pathlib.Path` works.
`validate_price_table`, `price_tokens` and `budget` lift what the generated function returns into
the values a Python caller had, the way Node's `fromJs` lifts the TypeScript's for `dumpJson`
(`_js_py_value` in the runtime: a safe integer is an `int`, any other number a `float`), so
`json.dumps` of an answer is the bytes Node writes. A top-level `tuple` handed to
`validate_price_table` or as `price_tokens`'s usage becomes a `list`, as `workplan`'s shim does,
so it is refused with the sentence it was refused with before. `PriceTableError` is the generated
class itself: it extends the `BantamError` adapter, which is `bantamkit.client.BantamError` with
JS's Error face, so `except BantamError` still catches it and `str(exc)` is the sentence. The
hand-written `jobbudget.BRIEF_EVENT` / `UNCOMMITTED_EVENT` are gone (nothing imported them).

**The adapters (`tools/ts2py-bantamkit/ts2py.toml`, measured in `tools/ts2py/RULES.md`, Adapters).**
Four where Python is the reference: `pyRepr` (`repr(str)`), `cmpCodepoint` (code-point order, what
`sorted()` does), `assetsRoot` (`bantamkit.assets.assets_root()`, which `assets.ts` mirrors) and
`BantamError` (`bantamkit.client.BantamError`, imported lazily so a module that does not use it
does not import `bantamkit.client`). Four Node builtins, each measured against Node 26.13:
`fs.existsSync` (`os.path.exists`; 18 path shapes equal), `fs.readFileSync(p, 'utf8')` (the
bytes decoded with one U+FFFD per maximal invalid subpart; 30,000 random byte strings and 2,000
files equal), `path.join` (Node's `lib/path.js` ported statement for statement; 60,000 random
joins equal on posix, 41,055 on win32 with the 18,945 its colon and device-name rules make refused)
and `process.env` (each runtime reads its own environment).

**The error shape across the fs seam (the #315 unknown).** `readFileSync`'s adapter raises the
`OSError` CPython's `open()` raises for the path, class, `errno`, `strerror`, `filename` and text
alike; a generated `catch` sees it as Node's fs Error, and where the TypeScript rethrows it or does
not catch it the Python caller gets that very exception (`tools/ts2py-bantamkit/tests/g1.rs`,
`fs_errors_reach_python_as_cpython_raises_them`, a missing file and a directory). A `catch`
catches only what JS could have thrown (`_js_catch`): a subset refusal (`ts2py: ...`), a
`RecursionError` or any other Python exception propagates.

**Python-side behaviour changes, all toward Node** (`before` is the hand-written module at
`e6655be7`; each is what `pricing.ts` / `jobbudget.ts` answer, and the first three are new
`--suite pricing` cases, red against the hand-written module):

| Input | Python before | Python now = Node |
|---|---|---|
| `load_price_table(<a directory>)` (`load: a-directory.json`) | raised `IsADirectoryError` | `PriceTableError: price table is not valid JSON: <path>` (the read throws inside the `try`) |
| a table holding an invalid UTF-8 byte inside a string (`load: latin1.json`) | `price table is not valid JSON` (`read_text` is strict) | loads; the byte reads as U+FFFD, as `readFileSync(p, 'utf8')` decodes it |
| a table starting with a BOM (`load: bom.json`) | `price table is not valid JSON` | unchanged (both keep the BOM, both parsers refuse it) |
| `load_price_table('')` | raised `IsADirectoryError` (`Path('')` is `.`) | `price table not found: ` (`existsSync('')` is false) |
| `decode_price_json('3000000.0')` / `('9007199254740993')` | `3000000.0` / `9007199254740993` | `3000000` / `9007199254740992`: `JSON.parse`'s numbers; a malformed text is still a `ValueError` with CPython's decoder message, a `bytes` argument is now outside the subset |
| `validate_price_table({..., 5: 1})` (a non-text key) | `unknown key 5` | `unknown key '5'` (a JS key is a string) |
| `format_micros(-1)`, `format_micros('5')`, `format_micros(1.5)` | `-1.999999`, `TypeError`, `ValueError` | `0.0000-1`, `0.000005`, `RangeError` (a `ValueError`): the function is documented for non-negative ints only |
| `budget(...)` with a float limit or `in_flight`, a refusal over a float view | `affordable` `19.0`, `"spent: 4.0 of 5.0"` | `19`, `"spent: 4 of 5"` (a figure is a double; the J87-1F / J87-1G rows above) |
| `refusal(view)` whose `remaining` lacks a declared dimension | raised `KeyError` | `None` (JS reads `undefined`, which is not short) |
| `load_price_table(<an unreadable file>)` (EACCES, found by J87-R) | raised `PermissionError` | `PriceTableError: price table is not valid JSON: <path>` (the read throws inside the `try`, as for a directory); still refused at `mcpserver` either way |
| hand-built tables outside the contract (`price_tokens` with `rates: {'m': None}`, a rate of `2.5`, `rates: None` / `[]`; `validate_price_table` with a tuple `rates`; `decode_price_json('-0')`), found by J87-R | `no rate recorded` / `AttributeError` / `PriceTableError` / `0` | Node's answer: a JS `TypeError` / `RangeError`, `no rate recorded`, a subset refusal, `-0.0`; a decode error is a `ValueError` but no longer a `json.JSONDecodeError`. The only caller (`tokenledger.py`) passes a validated table, so none is reachable from the product surface |

**Model names `Object.prototype` gives every object: fixed in both runtimes by J87-3F** (found
by J87-3; see the divergence-table row for `pricing` and `Object.prototype` model names).
`pricing.ts` now looks a model up with `Object.hasOwn` and builds `rates` with
`Object.fromEntries`, so the generated Python gives the same answer itself and the shim's
`_inherited_lookup` workaround is gone.

**Tests retired (#316: a duplicate goes once a conformance case covers it).** Each of these
`runtime-py/tests/test_pricing.py` tests had exactly the input of a `--suite pricing` case, and
Node's value for it stays pinned by the same-named test in `runtime-ts/test/pricing.test.mjs`:

| Deleted | Covered by |
|---|---|
| `test_the_units_are_what_they_say` | `the constants are what they are — python` (a literal) |
| `test_the_shipped_table_prices_nothing` | `the shipped table prices nothing — python` (a literal), `load: the shipped table` |
| `test_a_rate_without_a_date_is_refused_at_load` | `table: a rate with no recorded` |
| `test_a_rate_without_a_source_is_refused_at_load` | `table: a rate with no source` |
| `test_a_class_with_no_rate_and_no_tokens_is_not_a_refusal` | `partial rate: an unpriced class with zero tokens` |
| `test_a_usage_with_an_extra_key_refuses_rather_than_ignoring_it` | `full rate: an unknown class` |
| `test_a_half_micro_usd_rounds_up_and_not_to_even` | `a half rounds up, not to even — python` (a literal) |
| `test_format_micros_is_built_from_integers` (8 cases) | `format_micros(0)` ... `format_micros(9007199254740991)`, the same 8 values |
| `test_a_sub_cent_cost_survives_which_is_why_this_is_not_cents` | `full rate: a plain input cost` |
| `test_a_cost_above_two_to_the_53_refuses_rather_than_answering_wrong` | `full rate: a cost above 2**53` |
| `test_true_is_not_the_rate_one` | `table: true as a rate` |
| `test_the_offender_named_is_the_code_point_least_one` | `table: two unknown top keys` |
| `test_a_missing_table_names_the_path_it_looked_at` | `load: nope.json` |
| `test_an_undecodable_table_does_not_quote_the_decoder` | `load: broken.json` |
| `test_a_bare_infinity_is_not_valid_json_here_either` | `load: infinity.json` |

Kept: the Python-only inputs (a Python float count or rate, which the suite never sends because
it decodes JSON text; the env-var route; tuples), `TOKEN_CLASSES` as a tuple, and every test whose
input the suite does not spell. `test_jobbudget.py` keeps all its tests: none has exactly a
`--suite jobbudget` input (their limits and ledgers differ), and they are the per-side pins of the
J87-1F fixes. Four shim tests were added (`BantamError`, a `Path`, tuples, the pending names).

**Cost, measured (J87-3, macOS arm64, CPython 3.12.13; n = 9, medians; before = `e6655be7`,
after = this tree).** A first `import bantamkit` is unchanged (88.2 ms → 88.3 ms; it already
loads the runtime for the codec). The modules' own imports (with `bantamkit` loaded): pricing
0.096 → 0.188 ms, jobbudget 0.078 → 0.127 ms. Warm calls: `price_tokens` 1.5 → 22.3 µs,
`validate_price_table(decode_price_json(...))` of an 8-rate table 21.0 → 155.9 µs,
`refusal(budget(...))` over a 42-line ledger 11.1 → 113.4 µs. Every one is over 20% and every one is
the JS-semantics runtime (`_js_get`, `_js_in`, `_js_put`, the generated BigInt arithmetic), as
#315 found for the codec. What a user meets: `shiftwork.plan_batches` with a budget and a 42-line
ledger 12.49 → 12.76 ms (+2.1%), `load_price_table` + `price_tokens` 0.023 → 0.075 ms.

### The event log, the token ledger and the log segment (#316 G2, J88-2)

Since J88-2 `bantamkit.eventlog`, `bantamkit.tokenledger` and `bantamkit.storage.logsegment` run
code compiled from `runtime-ts/src/eventlog.ts`, `tokenledger.ts` and `storage/logsegment.ts`:
`_generated/eventlog.py` (225 lines), `_generated/tokenledger.py` (468) and
`_generated/logsegment.py` (554), from ONE ts2py call with G1's two modules (the token ledger
imports `pricing` and the event log imports the log segment, and an import between compiled
modules resolves only inside one call; G1's output is byte-identical). The hand-written modules
(354, 489 and 401 lines) are retired; what is left under those names is a shim (221,
257 and 177 lines, most of each the rationale docstring the TypeScript
points readers to). `pyjson`, `pyjsonschema` and `pysem` are not compiled: they are Node's
emulation of CPython (J88-1's reading, confirmed), so the three modules reach them only through
adapters onto Python itself.

**What the shims keep (Python-only conveniences).**

- *Paths are `Path`s.* `LogSegment(path)`, `EventLog(path, requires_dir=...)`, `default_path`,
  `resolve_path`, `tokenledger.read(root, prices=...)` and `write_over` / `rewrite_held` take a
  `Path` or a string and hand the generated code `str()`; `LogSegment.path`, `segments()`,
  `EventLog.path` / `requires_dir`, `default_path` and `tokenledger._walk` answer `Path`s. A literal
  `BANTAMKIT_EVENT_LOG` path keeps its exact spelling: `resolve_path` and `EventLog.path` answer a
  `Path` whose `str()` (and `os.fspath`) is the string as given, trailing `/` and `//` included,
  because the TypeScript opens the string as spelled and a plain `Path` would normalise it (such a
  `Path` is equal to, and hashes as, the plain `Path` of its spelling; a path derived from it, `/`
  or `.parent`, answers as an ordinary one). J88-RF F3: it works on every Python `requires-python`
  admits (it raised `TypeError` on 3.11 and 3.10, where `Path.__init__` is `object.__init__`);
  `test_eventlog.py::test_a_literal_path_keeps_its_spelling_on_every_python`, run on 3.11, 3.12,
  3.13 and 3.14.
- *Python names.* `LogSegment(path, *, wait_ms=None, stale_ms=None, poll_ms=None)` (the
  TypeScript's `{waitMs, staleMs, pollMs}`), `fold_lines`, `.skipped` and `.size`;
  `EventLog(path, cap_bytes, clock, requires_dir)`, `.cap_bytes`, `.requires_dir`,
  `.write_failed`, `from_env(store_root, env=None, clock=...)` (`None` is `os.environ`);
  `tokenledger.read(root, model=None, prices=None)`.
- *`rotate(max_bytes=None)` reads `logsegment.ROTATE_BYTES` when it is called*, so a caller or a
  test that sets the module attribute moves the default (the hand-written default was bound at
  definition time).
- *Tuples are lists.* A tuple in an `append`ed object, a `fold` reducer's rows, `dumps_line` or
  an event `detail` is handed over as a list, as `json.dumps` wrote one; `fold_lines` hands its
  reducer `(row, line)` tuples, as before. An object nested past the recursion limit is handed
  over unconverted, and the generated serialiser refuses it (below).
- *Shiftwork's arguments: tuples are lists, subclasses are their values (G5, J93-RF; owner ruling
  2026-11-29 on J93-R F1).* `clock_out` and `draft` tag their JSON arguments at one boundary
  (`_tag` in `shiftwork.py`). A tuple there is a list, and a subclass of `str`, `int` or `float`
  (a str-`Enum`, an `IntEnum`) or of `dict` or `list` is its base value, `bool` staying `bool`, as
  main's hand-written module took them through `json.dumps`: accounting `{"t": (1, 2)}` writes
  `"t": [1, 2]`, a str-`Enum` `model` writes `"a"`. The J93-P fast pass stays exact-type; the
  general path converts. A value `json.dumps` does not write (a set, bytes, a `Path`, an object) is
  `TypeError: shiftwork takes JSON values; <type> is not one`, a `TypeError` as main raised; so is a
  dict key that is not a `str` (G2 coerces one as `json.dumps` does; here it stays the J93-3
  refusal, and main's `{5: "x"}` nested in an accounting line, which it wrote as `{"5": "x"}`, is
  one more answer that moved). ~~One shape moved: main's `draft` checked `isinstance(..., list)`, so a
  tuple of tickets, a tuple `depends_on` or a tuple of `artifacts` was refused there (`tickets must
  be a non-empty list`, `nodes[0].depends_on must be a list of strings`, `artifacts must be a list`);
  now it drafts as the list does
  (`test_shiftwork.py::test_a_tuple_is_a_list_where_mains_list_check_refused_it`).~~
  **Superseded the same day (owner ruling 2026-11-29, "refuse like main"):** `draft` refuses a
  tuple or a set where main tested `isinstance`, with main's sentence at main's place in the
  refusal order: `tickets` (`tickets must be a non-empty list`), a ticket that is a set
  (`tickets[0] must be an object`), a ticket's `depends_on`, empty tuple included
  (`nodes[0].depends_on must be a list of strings`, from the work planner, after every ticket's
  fields), `repo` (`repo must be an object`) and `artifacts` (`artifacts must be a list`). The
  shim (`_draft_list_checks`) hands each such value to the generated `draft` as `False`, a JSON
  value of the wrong kind, so the generated check gives the sentence; everywhere else a tuple
  stays a list. Pinned by `test_shiftwork.py::test_draft_refuses_a_tuple_or_a_set_where_main_checked_isinstance`
  (19 rows against the 0.40.0 source's answers, red with the shim call removed). Over the J93-RF
  probe's 86 inputs this tree now gives 0.40.0's answer on 72; the 14 left are six shapes 0.40
  answered by accident and eight `TypeError` wordings (`docs/python-1.0.0-migration.md`, row 40).
- *Known 1.0.0 limit: a Windows device path as a checkpoint path (J93-RF, owner ruling
  2026-11-29).* `path_resolve` answers every shape `path.win32.resolve` answers (`tools/ts2py/RULES.md`,
  *Adapters*), but `_repo_root` (clock_in with an open question, clock_out with follow-ups) then
  joins `.git` onto the resolved path, and the `path.join` win32 port's subset refuses
  `\\?\C:\repo\cp.json` (`ts2py: path.join on win32 of a path with a colon past a drive is
  outside the subset`) and `\\.\pipe\cp.json` (`ts2py: path.join on win32 of a device root is
  outside the subset`), a `TypeError`, where Node answers. Not implemented for 1.0.0; pinned by
  `test_shiftwork.py::test_a_windows_device_checkpoint_path_is_refused_by_the_join_subset`. UNC,
  rooted and drive-relative checkpoint paths walk to their root as Node's do
  (`test_a_unc_checkpoint_walks_to_its_repo_root_as_node_does`).
- *Python-only values are what `json.dumps` made of them (J88-RF F6).* A float subclass (an
  `Enum` over `float`) is its float value, never its `repr`; a dict key that is not a string is
  coerced as `json.dumps` coerces it (`7` -> `"7"`, `2.5` -> `"2.5"`, `True` -> `"true"`, `None`
  -> `"null"`), the same in `dumps_line`, `append` and `encode_record` (the event log dropped such
  a key silently at `eb929048`), and any other key is `json.dumps`'s `TypeError`.
- *The token ledger's answer* is the frozen `Ledger` / `Session` / `Omission` dataclasses built
  from the generated document; `Ledger.as_json()` is the generated `asJson` over `as_dict()` (a
  ledger-shaped document itself); `OMISSION_ORDER` and `DEFAULT_RELATIVE_PATH` stay tuples.
- *`TokenLedgerError` is the generated class*, a `bantamkit.client.BantamError` through the
  `BantamError` adapter, so `except BantamError` and `mcpserver`'s handler still catch it.
- *`EventLog.raised(tool, exc)` records `type(exc).__name__`*, the CPython reference the
  TypeScript's `typeNameOf` reproduces for every exception Node can throw. The generated
  `typeNameOf` would answer `OSError` for an OSError subclass a Python handler constructs with no
  errno, or one whose errno `pyfs.ts`'s eleven-row table omits (`TimeoutError`,
  `ConnectionRefusedError`); the shim keeps the Python class name there.
- `_split`, `_load` and `_is_old` stay importable (`touch/log.py`), now the generated functions.

**The adapters** are in `tools/ts2py-bantamkit/ts2py.toml` and measured in `tools/ts2py/RULES.md`
(*Adapters (J88-2)*): 37 new rows. Node builtins (22): the `node:fs` calls the three modules make
(`statSync`, `lstatSync`, `fstatSync` and `Stats`, `readdirSync`, `mkdirSync`, `renameSync`,
`rmSync`, `linkSync`, `openSync`, `closeSync`, `writeSync`, `readSync`, `appendFileSync`),
`path.dirname` / `basename`, `zlib.gzipSync` / `gunzipSync`, `crypto.randomBytes`,
`Buffer.from` / `concat` / `alloc`, `process.pid`, `process.env` read as a value. Python is the
reference (15): `pyfs.ts`'s `cmpCodepoint`, `pyExists`, `pyIsDir`, `pyJoin`, `pyParent`, `pyName`,
`osErrorClassName` and `PyOSError` (it is the CPython OS seam); `store.ts`'s `bantamkitDirFor` and
`ensureBantamkitGitignore` and `lock.ts`'s `exclusive`, `LOCK_STALE_MS`, `LOCK_POLL_MS`, which G3
and G4 have not generated yet (so the hand-written Python each ports is the function, and
`--suite store` / `--suite storage-lock` compare them). Extended: `TextDecoder` (`fatal`,
`ignoreBOM`: 40,000 byte strings equal), `readFileSync` with no encoding (the bytes),
`existsSync` (a NUL answers false, a lone surrogate is looked up as U+FFFD, as Node).

**The error shape and the writes.** Every fs adapter raises the `OSError` CPython raises for the
call; a generated `catch` sees it as Node's fs Error, reads its `code` as libuv's errno name, and
where the TypeScript does not catch it the Python caller gets that very exception
(`tools/ts2py-bantamkit/tests/g2.rs`, `g2_fs_adapters_answer_like_node`: an uncaught `statSync` failure is
`os.stat`'s own `FileNotFoundError`, class, errno, strerror, filename, args and text). A crash-safe
write is the same order it was: `<target>.<pid>.<hex>.tmp` opened `wx` with mode 0o666, written,
closed, renamed over the target, the temp removed when the rename is refused, and no fsync on
either side (`test_storage_log.py::test_write_over_and_rotate_write_temp_then_rename` and its twin
in `runtime-ts/test/storage-log.test.mjs` trace the calls on each side; the hand-written module
opened the temp without `O_TRUNC`, a no-op with `O_EXCL`). J88-RF F1: every write of a whole buffer (`writeOver`,
`LogSegment`'s temp writer, `append`) goes through `writeAll`, which writes the rest after a short
count, so a disk that fills mid-write is the ENOSPC of the next `writeSync` and the temp is removed
with the log byte-unchanged, as main's buffered `write` answered; at `eb929048` both runtimes renamed
the short temp over the log (800 rows folded to 269 on a full tmpfs). A short `append` now answers
`false`, as main's did; the bytes it did write stay on disk as a cut line (as on main), and the next
append starts on a new line. `test_a_short_write_renames_nothing_over_the_log` and its Node twin
inject the short writer; an emptied live file is no bytes and so no `write(2)`, which the trace
tests now record.

**Closed by G2.** Every `G2 as Node` row in *Where the two runtimes deliberately differ* and the
J69-4 caller-object row is CLOSED: the cases agree, and each answer is pinned PER SIDE by a
literal, because both runtimes now run one source and a change to the TypeScript moves both at
once, which no differential can see. `--suite eventlog` 111 cases, `tokenledger` 66, `storage-log`
286 with 1 ruled (the `.gz` raw bytes, below), 0 `ruling: G2 as Node` left.

**Python-side behaviour changes, all toward Node** (`before` is the hand-written module at
`f22d9a8e`; measured by a scratch differential over both trees):

| Input | Python before | Python now = Node |
|---|---|---|
| everything in the eleven `G2 as Node` rows and the J69-4 row | the Python answers those rows record | Node's answers those rows record |
| `LogSegment.read` of `{"f":1.0}` / `{"z":-0}` / `{"b":18446744073709551616}` | `1.0` / `0` / the exact int | `1` / `-0.0` / `1.8446744073709552e+19` (JS numbers, `JSON.parse`'s reading) |
| `LogSegment.read` over an EMPTY `<path>.1.gz` | read as no lines, `skipped` 0 | one unreadable segment, `skipped` 1 (`gunzipSync` throws Z_BUF_ERROR; CPython's `gzip.decompress(b"")` returns `b""`) |
| `dumps_line` / `append` of an object nested past Python's recursion limit (~990 levels) | written (CPython's C encoder) | a `TypeError` refusal out of the call (the generated serialiser recurses; Node writes up to a stack-dependent ~5,100 levels and answers `false` past them, which no Python reproduces) |
| `dumps_line` of NaN / Infinity | `ValueError` | `RangeError`, a `ValueError` subclass |
| `format_timestamp(2**60)` / `(nan)` | `OverflowError` / `ValueError` | `RangeError: Invalid time value` (a `ValueError`) |
| `encode_record(..., None)` | `TypeError` | the generated `TypeError` (a `TypeError` subclass) |

**The switch is lowercased only when it is ASCII (J88-RF F2).** `resolvePath` and `fromEnv` match
`BANTAMKIT_EVENT_LOG` against ASCII tokens; a spelling holding any non-ASCII code point is left as
it is, because the one code point whose lowercase is ASCII is U+212A (to `k`, which no token holds;
`eventlog.test.mjs` re-measures all 1,114,112 on every run). Node's answer is unchanged for every
input, and the generated Python no longer raises the subset's `TypeError` for U+03A3 or U+1C89
(`toLowerCase` of a code point the two Unicode tables map apart), which `EventLog.from_env` did at
`eb929048`; `--suite eventlog` compares eight such spellings.

The gzip ruling stays as it was: a rotated segment's raw `.gz` bytes are `gzip.compress(mtime=0)`
on the Python side and Chromium zlib's stream on Node's (J88-2 measured 300 of 300 inputs apart at
level 6 as well), and only the decompressed bytes are compared.

**Tests retired.** Each had exactly the input of a conformance case, now a literal per side:

| Deleted | Covered by |
|---|---|
| `test_eventlog.py::test_the_cap_is_one_mebibyte_and_keeps_one_generation` | `--suite eventlog` `LITERAL: the constants are what docs/eventlog.md says — python` (`CAP_BYTES: 1048576`) |
| `test_tokenledger.py::test_every_line_is_counted_or_omitted_over_the_committed_corpus` | `--suite tokenledger` `LITERAL: the committed corpus counts what it counts — python` (19 lines, 7 requests, 12 omitted, over the same corpus) |

Changed: `test_storage_log.py::test_an_unlocked_append_writes_under_its_marker` spies on
`os.open` (the generated module opens the log as `fs.openSync` does) instead of `builtins.open`.
Added: the crash-safe write's order, on both sides (above). Every other test is kept: their
inputs are not the suites'.

**Cost, measured (J88-2, macOS arm64, CPython 3.12.13; n = 9, medians; before = the
hand-written modules at `f22d9a8e`, after = this tree).** Over 20% is flagged.

| Path | Before | After | |
|---|---|---|---|
| cold `import bantamkit.eventlog` (fresh process) | 87.2 ms | 86.9 ms | -0.3% |
| cold `import bantamkit.tokenledger` | 87.1 ms | 88.0 ms | +1.1% |
| cold `import bantamkit.storage.logsegment` | 86.5 ms | 86.8 ms | +0.3% |
| `EventLog.record` (warm, one record appended) | 112 µs | 175 µs | **+56% (over)** |
| `encode_record` (warm) | 2.5 µs | 13.0 µs | **+423% (over)** |
| `tokenledger.read(...).as_json()` over 2,000 lines in 20 transcripts | 6.0 ms | 19.4 ms | **+225% (over)** |
| `LogSegment.append` (warm) | 92.9 µs | 107.6 µs | +15.9% |
| `LogSegment.read` of 300 lines | 0.36 ms | 0.46 ms | **+31% (over)** |
| `LogSegment.fold` (warm) | 0.62 ms | 0.70 ms | +13.3% |
| `--hook` PostToolUse, a process | 364 ms | 371 ms | +2.0% |
| `--hook` on an unparsable event (a hook-log line through `LogSegment`) | 360 ms | 365 ms | +1.1% |
| `--hook` SessionStart | 368 ms | 370 ms | +0.5% |
| a process: `EventLog.from_env(..., on)` + 20 records | 97.8 ms | 98.1 ms | +0.3% |

Every one over the bar is the JS-semantics runtime in a warm loop (`_js_get` on every field, the
generated `JSON.stringify` / `JSON.parse`, the UTF-16 split), as #315 and G1 found; what a user meets
(a hook process, a server's event-log write, a module import) is within 2%. `token_ledger` over a
large real corpus is the one surface that pays the multiple (≈3.2x on the read); it is an
on-demand report, not a per-call path.

### The usage ledger (#316 G3 U1, J89-2); retrieval stays hand-written

Since J89-2 `bantamkit.memory.usage` runs code compiled from `runtime-ts/src/memory/usage.ts`:
`_generated/usage.py` (495 lines), from the same ts2py call as G1 and G2 (the ledger imports the
compiled log segment; G1 and G2's output is unchanged but for G3-10's local renames,
`tools/ts2py/RULES.md`). The hand-written module (364 lines) is retired; `memory/usage.py` is a
shim (203 lines). `pyfs.pyRealpath`, `pysem.pyPow` and `node:crypto`'s hash reach Python through
the adapter seam (RULES.md, *Adapters (J89-2)*): `pyRealpath` and `pyPow` onto the CPython function
each ports (`usage.os_realpath`'s `os.path.realpath` under the G2 path policy; `float ** float`),
`createHash('sha256').update(s, 'utf8')` onto `hashlib` over Node's UTF-8 with the G2 path policy
for a surrogateescape code point, so J89-1F's `storeId` cases (dangling symlink, a path below one,
a lone surrogate) and the ruled U+DC80 case are answered by the adapters unchanged.

**What the shim keeps (Python-only conveniences).**

- *Paths are `Path`s*: `UsageLedger(home, store_root, fold_lines=None, rotate_bytes=None)`,
  `store_id`, `os_realpath`, `missed_writes` and `status_line` take a `Path` or a string;
  `UsageLedger.path` is a `Path`.
- *Python shapes*: `weights` and `last_used_map` answer `dict`s (weights as `float`), `census` a
  tuple, `last_used` / `keywords_copy` `None` for nothing; `reduce_usage` takes `(row, line)`
  tuples (`storage/retention.py`).
- *Call-time constants*: `LEDGER_FOLD_LINES`, `LOCK_WAIT_MS` (this module) and
  `logsegment.ROTATE_BYTES` are read each time a ledger is used, as the hand-written ledger read
  them; `LOCK_STALE_MS`, `LOCK_POLL_MS`, `USAGE_HALF_LIFE_DAYS` and `WEIGHT_MAX` assigned on the
  shim (or by `monkeypatch`) are assigned on the generated module, which reads them at call time.
  `USAGE_HALF_LIFE_DAYS` and `WEIGHT_MAX` stay floats.
- *`_parse(ts)` answers seconds or raises `ValueError(f"not a ledger timestamp: {ts!r}")`* (it is
  `touch/*`'s and `skillmine`'s timestamp reader), and `weights` / `fold` raise that same
  `ValueError` for a bad `now`, as before (the generated ledger would raise node's `Error`).

**TypeScript refactors, each pure (Node's answers unchanged; `npm test` and `--suite recall-usage`
green):** `parseTs` counts days with Hinnant's `days_from_civil` instead of `new Date(0)` +
`setUTCFullYear` + `setUTCHours` (`usage.test.mjs` holds the two equal on all 3,652,059 days of years
1..9999) and keeps its answers in a bounded memo (a read parses each `ts` twice); `export { reduce as
reduceUsage }` became the function's own name; `Math.pow` became `pysem.pyPow`; the newline count is
a `latin1` split (Node measured faster: 72 µs against 91 µs over a 5,000-line ledger); `weightsOf`
and `valid` read each field once.

**Python-side behaviour changes, all toward Node** (`before` is the hand-written module at
`b3e570be`):

| Input | Python before | Python now = Node |
|---|---|---|
| a folded weight on a tie at the tenth decimal (a use 140 days before the fold: `0.5 ** 10` = 0.0009765625) | `"weight":0.000976562` (`f"{w:.9f}"`, half to even) | `"weight":0.000976563` (`toFixed(9)`, the larger) — a different ledger byte on disk; `--suite recall-usage` `tie: …` and `LITERAL: J89-2 a folded weight of 0.5 ** 10 is written 0.000976563` (red at b3e570be) |
| `append` past the fold threshold with a `ts` the fold cannot parse | the event written, then `ValueError` out of `append` | the event written, `False` |
| `UsageLedger(home, ...)` with `..`, `.` or a doubled separator in `home` | `.path` kept them (`Path(home) / ...`) | `path.join` normalises them (the same file); `missed_writes` / `status_line` key on that spelling |

**Found by J89-2, pinned UNRULED; CLOSED toward Node by J89-3**: a folded line dated far past `now`
(`9999-12-31`) decays by `0.5 ** (age / 14)` with a huge negative age; CPython's `**` raises
`OverflowError`, so the reference's `weights` and the recall that reads them raised, where node's
`Math.pow` answers Infinity and the fact weighs Infinity. Since J89-3 the `pyPow` adapter answers
Infinity where `**` overflows, and nowhere else (*Retrieval* below). (The dotless-i `tonight`
difference is in the D2 row above.)

**No `ruling: G3 as Node` case closed.** The two `G3 as Node` rows (a store root holding a NUL or a
lone U+D800) belong to `store.ts` (U2); `--suite store` still has its 13 ruled cases, none stale,
and the ruled U+DC80 `storeId` case stays (`--suite recall-usage`, 2 ruled: it and the new unruled
one).

**`memory/retrieval.ts` compiled, answered every case, and was NOT shipped generated.** J89-2
lowered everything it needs (G3-1 to G3-7 in RULES.md; `pysem` adapters for `round(x, 9)`,
`math.log`, `math.log1p`, NFKC + `lower` and the word-character test; `Float64Array` as arrays of
doubles) and `--suite recall-retrieval` (156), `recall-strings`, `recall-queries` and `recall-gate`
were green against it. Then `runtime-py/tests/test_storage_bar.py`, the #204 bar declared before any
number existed (a 5,000-fact recall at most 15 ms at p50), went red: **78.15 ms** against 6.1 ms for
the hand-written module (same machine, `before` tree). Warm calls, n = 9 medians (µs):
`bm25_segments` over 5,000 docs and 4 terms 1,366 -> 31,901 (+2,236%), `rank_columns` over 5,000
1,132 -> 26,662 (+2,256%), 5,000 `weight_of` 421 -> 17,065 (+3,956%), 5,000 `stale` 1,134 -> 6,548
(+478%), `tokenize_v2` of mixed-script text 37 -> 47 (+25%), `bm25_scores` over 200 docs +5.5%.
The cause is structural, not a missing helper: the hot loops do arithmetic on array elements and
Map values, which the fact system (SUBSET.md, *Types*) cannot prove numeric, so every `+`, `/`,
index read and write is a JS-semantics call, and `rank_columns`'s comparator sort calls Python once
per comparison where the hand-written module sorted by key at C speed. What generating it needs:
typed arrays whose elements are proven doubles (`Float64Array` as `array('d')`), number facts that
flow from such arrays and from a `typeof x === 'number'` narrowing, and a comparator-to-key lowering
for `(a, b) => f[b] - f[a] || a - b`. Until then `bantamkit.memory.retrieval` stays the hand-written
reference, `retrieval.ts` stays as it was, and the J89-2 rules it would use are pinned by
`tools/ts2py-bantamkit/tests/g3.rs`'s probe.

**Cost, measured (J89-2, macOS arm64, CPython 3.12.13; n = 9, medians; before = `b3e570be`, after =
this tree).** Over 20% is flagged. The user paths run over a 307-fact store whose usage ledger holds
3,000 recall events at distinct second-resolution times (a heavy user), rebuilt fresh for each run.

| Path | Before | After | |
|---|---|---|---|
| cold `import bantamkit.memory.usage` (fresh process) | 88.5 ms | 89.6 ms | +1.2% |
| cold `import bantamkit.memory.store` | 89.6 ms | 89.5 ms | -0.1% |
| `UsageLedger.weights` over 200 events (warm) | 654 µs | 755 µs | +15.4% |
| `UsageLedger.append` (warm, 200-line ledger) | 122 µs | 124 µs | +1.4% |
| `store_id` (warm) | 14.9 µs | 16.7 µs | +12.2% |
| `UsageLedger.fold` of 300 events (warm) | 782 µs | 1,177 µs | **+50.6% (over)** |
| `recall` over the store, warm, unstamped | 10.04 / 10.16 ms | 11.55 / 11.55 ms | +14.4% |
| `recall` over the store, warm, stamped (`memory_recall`) | 10.73 / 11.07 ms | 12.44 / 12.27 ms | +13.3% |
| `recall` in a fresh process (import included) | 102.7 / 102.8 ms | 116.3 / 118.4 ms | +14.2% |
| `--hook` UserPromptSubmit over the store, a process | 367.8 / 368.7 ms | 378.5 / 377.5 ms | +2.6% |
| `test_storage_bar` 5,000-fact recall p50 (usage generated, retrieval hand-written) | 6.1 ms | passes (<= 15 ms) | |

The fold is the one path over the bar; it runs once per 5,000 appended lines (and at Retention), not
per recall. Before J89-2's runtime fast paths (RULES.md G3-11), the memo and the `latin1` count, the
same tree measured `weights` +1,023%, `append` +198%, warm recall +1,040% and the hook +28%: the
JS-semantics runtime's per-operation cost, which G2 met in warm loops too.

**Tests.** Added (`test_memory_usage.py`): the ledger is the generated class; lock constants set on
the shim reach the generated module; the tie; the bad-`ts` auto-fold; the joined path. None retired.

### Retrieval (#316 G3, J89-3): generated, after numeric lowering in ts2py

Since J89-3 `bantamkit.memory.retrieval` runs code compiled from `runtime-ts/src/memory/retrieval.ts`:
`_generated/retrieval.py` (888 lines), from the same ts2py call as G1, G2 and the usage ledger. The
hand-written module (476 lines at `b3e570be`) is retired; `memory/retrieval.py` is a shim (419
lines). J89-2 had compiled the module and kept it hand-written because a 5,000-fact recall took
78 ms against the #204 bar of 15 ms; J89-3 gave ts2py what that code needed, and only where the
TypeScript proves it (`tools/ts2py/SUBSET.md`, *Typed arrays and counted loops*; `RULES.md`, J89-3):
a `Float64Array` whose elements are proven floats, native IEEE arithmetic on proven floats, counted
loops whose array bounds and element numbers are checked once before they run, and the key sort
`(a, b) => t[b] - t[a] || a - b`. The bar now measures **7.0 ms** (`test_storage_bar.py` passes).

**What the shim keeps (Python-only conveniences).**

- *Python shapes in*: a `Doc` (frozen dataclass), a `Candidate` (`NamedTuple`, `layer_order`),
  `Columns` (`NamedTuple`), dicts for `df`, `segs`, `postings` and usage, and `(weights, length)`
  rows are handed over as the objects, Maps and arrays the TypeScript reads. `doc_terms` answers
  `(dict, float)`, `weight` / `weight_of` / `length_of` a float, as before.
- *Constants*: `FIELD_BOOST` and `STALE_WORDS` stay tuples and every numeric constant a float.
  `W_TYPE` is a dict whose every write rebuilds the generated `Map` (`tune.py` assigns
  `W_TYPE["feedback"]`). `GATE_FLOOR`, `GATE_RATIO`, `W_TYPE_OTHER`, `W_FRESH_DEMOTE`, `W_USAGE`,
  `W_CONTEXT`, `W_FLOOR` and `QUERY_WEIGHT` assigned on the shim (or by `monkeypatch`) are assigned,
  as floats, on the generated module, which reads them at call time.
- *Scorers*: `BM25F`, `Bm25fScorer` and `QueryScorer` are Python classes over the generated ones
  (`column(cols, vecs)` takes `Columns`; `fallback` is settable; `QueryScorer.column` can be patched
  on the class, as `queries_ref.py` does). `Scorer` stays the `Protocol`.
- *The skill miner's names*: `_nospace(cp)` is the generated `nospace`, `_wordchar(ch)` the
  `pyWordchar` adapter.

**TypeScript refactors, each pure (Node's answers unchanged; `npm test` and every `recall-*` suite
green).** From J89-2's attempt: CPython's `round(x, 9)` (with the J68-5 fast path), `math.log`,
`math.log1p`, NFKC + `lower` and the word-character test moved into `pysem.ts` as `pyRoundFloat9`,
`pyLog`, `pyLog1p`, `pyNfkcLower`, `pyWordchar` (`roundHalfEven` is `pysem.pyRoundFloat`, `WORDCHAR`
moved there too; `skilllabel.ts` imports it from `pysem`), each mapped onto the CPython function it
ports; `forEach` loops became counted loops; `context?.get(...)` an explicit test; `rank` collects
its order in an array; `bm25Rows` asks `'scan' in row`; parameter properties became fields. New in
J89-3: `bm25Segments` and `rankColumns` keep their `Float64Array`s (J89-2 had turned them into plain
arrays) with the division's denominator in a `const`, the scores are written into `lengths.slice()`
(as fast in V8 as the `new Array(m)` it replaces, which ts2py would have to hold holes for: a `push`
loop measured 13% slower), and `rankColumns` takes its maximum in a counted loop. Node, interleaved
medians against `b3e570be`'s build (25 rounds; `bm25Segments` over one run per term 37.7 against
36.5 us in three more runs of 2,500): every function within 5% (`bm25Segments` +3.3%, `weightOf`
+2.3% / +3.9%, `stale` +4.1% / -5.2%, the rest within 2.5%).

**Python-side behaviour changes, all toward Node** (`before` is the hand-written module at
`b3e570be`. A differential of the two Python modules, 27,000 calls over edge inputs (NaN, ±0,
±Infinity, 5e-324, mixed scripts, U+0130 / U+0131, lone surrogates) to `tokenize_v2`,
`strip_nospace`, `stale`, `query_terms`, `weight_of`, `gate`, `rank_columns`, `length_of`,
`bm25_segments` and `bm25_scores`, values compared as doubles, found only `rank_columns`, 415 times;
the last two rows are by reading the code):

| Input | Python before | Python now = Node |
|---|---|---|
| `rank_columns` with a NaN weight (`[3, 1, 2, 5, 4]`, weights `[NaN, 1, NaN, 1, 1]`) | `sorted(admitted, key=final, reverse=True)` over NaN keys: `[0, 1, 2, 3, 4]` | V8's sort with the comparator a NaN makes inconsistent: `[0, 3, 4, 1, 2]` |
| `rank_columns` whose best score is Infinity or NaN at ratio 0 (`ratio * best` is NaN) | `max(floor, NaN)` is `floor`, so every positive score was admitted | `Math.max(floor, NaN)` is NaN, so nothing is admitted: `[]` |
| `gate(scores)` / `rank(...)` after `GATE_FLOOR` was reassigned | the default floor bound when the module was imported | the default read when called (a JS default parameter) |
| a score list that is all zeros (no query term, `n <= 0`) | `[0.0, ...]` | `[0, ...]`: the same numbers, spelled as ints |

`--suite recall-retrieval` `J89-3 rankColumns on raw columns (NaN, infinities, -0, ties): node
against python, 125 runs` and two per-side literals pin the first two (3 cases red against the
hand-written module, green now).

**The usage ledger's far-future line (J89-2's UNRULED pin), closed toward Node.** `pyPow`'s adapter
answers Infinity where CPython's `**` raises OverflowError, and changes no other result (a
ZeroDivisionError stays one). `--suite recall-usage`'s `future:` case is an agreeing case now (red
before the adapter changed: 2 failures) with a per-side literal for each runtime;
`test_memory_usage.py` pins the Python side.

**Cost, measured (J89-3, macOS arm64, CPython 3.12.13; n = 9 medians; before = `b3e570be`, J89-2 =
`181d7a8f` (usage generated, retrieval hand-written), after = this tree).** Over 20% against
`b3e570be` is flagged with its cause.

| Path | Before | J89-2 | After | vs before |
|---|---|---|---|---|
| #204 bar: 5,000-fact recall p50 of 20 (bar 15 ms) | 6.10 ms | 6.16 ms | 7.13 ms | +16.9% |
| `recall` over the 307-fact store, warm, unstamped | 10.40 ms | 11.65 ms | 12.64 ms | **+21.5%** (J89-2's ledger +12.0%, retrieval +8.5%) |
| `recall`, warm, stamped (`memory_recall`) | 10.85 ms | 12.45 ms | 13.42 ms | **+23.7%** (J89-2's ledger +14.7%, retrieval +7.8%) |
| `recall` in a fresh process, import included | 102.5 ms | 120.4 ms | 121.2 ms | +18.2% (retrieval +0.7%) |
| `--hook` UserPromptSubmit, a process | 362.4 ms | 382.0 ms | 385.4 ms | +6.4% (retrieval +0.9%) |
| cold `import bantamkit.memory.retrieval` | 95.3 ms | | 96.1 ms | +0.8% |

Warm calls (us, two runs each; the user paths above are what they cost a recall):

| Call | Before | After | |
|---|---|---|---|
| `bm25_segments`, 5,000 docs, 7 terms of one run each (the bar's shape) | 1,998 / 2,012 | 2,241 / 2,224 | +12% / +11% |
| `bm25_segments`, 5,000 docs, 4 terms of ~1,500 one-doc runs | 1,318 / 1,314 | 6,885 / 6,898 | **+422%**: each run is a turn of the outer loop over `seg[j]`, `seg[j + 1]`, `seg[j + 2]`, whose step of 3 and offsets the proven copy does not cover, so it runs the general lowering (about 1 us a run); the per-doc work inside is proven |
| `rank_columns` over 5,000 | 1,142 / 1,145 | 1,636 / 1,633 | **+43%**: one Python loop where the hand-written module mapped at C speed, and `x * weights[i]` through `_js_mul` (two proven numbers, neither proven a float) |
| `weight_of`, 5,000 calls | 421 / 436 | 11,456 / 11,528 | **+2,600%**: a scalar function of a Map value and adapter results, which prove nothing, so every operation is a JS-semantics call (`store` calls it once per type and once per used fact, not per row) |
| `stale`, 5,000 calls | 1,151 / 1,107 | 6,467 / 6,491 | **+470%**: the string helpers per character (the hot index calls it once per fact it writes) |
| `tokenize_v2`, mixed-script text | 38 / 37 | 46 / 47 | **+25%**: the code-unit loop; ASCII text is 94% faster (the `[a-z0-9]+` fast path) |
| `bm25_scores` over 200 docs | 10,573 / 10,414 | 10,225 / 10,200 | -3% |

**Tests.** Added (`test_memory_retrieval.py`): the module is the generated one and keeps the miner's
names; `W_TYPE` writes reach the generated Map; `GATE_FLOOR` is read at call time; the two moved
`rank_columns` answers. (`test_memory_usage.py`): the far-future line weighs Infinity. None retired.

### The store's constructs (#316 G3 U2, J89-4a): ts2py compiles `memory/store.ts`; generating it is J89-4b's

J89-4 counted 86 refusals compiling `runtime-ts/src/memory/store.ts` with the G1/G2/G3 call; J89-4a
leaves none (`tools/ts2py-bantamkit/tests/g3_store.rs` `j89_4a_store_compiles_with_the_committed_modules`;
the rules and the 34 adapter rows are in `tools/ts2py/RULES.md`, J89-4a). `store.py` is still the
hand-written module: no committed generated file changed (`workplan`, the codec, G1, G2, usage and
retrieval recompile byte for byte), only the runtime and adapter support modules ts2py writes.

**D1, fixed in Node (the orchestrator's ruling: python is right).** `candidatesDone`'s `ordinal` built
the day with `Date.UTC(y, mo - 1, d)`, which reads a year 0-99 as 1900-1999, so the year read back
differed and a fact `created` in 0001-0099 was never aged, where store.py's
`date.fromisoformat(...)` ages it. The day is now `parseTs(`${iso}T00:00:00Z`) / 86_400_000`
(`usage.ts`'s `daysFromCivil`, already held equal to `Date.UTC` on every day of years 1..9999); year
0000 and every impossible day stay refused on both sides. `--suite store`'s UNRULED case went STALE
by design and is the agreeing case `J89-4a candidates_done(older_than_days=0): created in the years
0001-0099` with a literal for each side (red against the old ordinal on a scratch copy: 2 failures).
30,000 seeded strings: the new ordinal agrees with `date.fromisoformat` (behind `_ISO_DAY_RE`) and
with the generated `usage.parse_ts` on every one; the old one disagreed on 3,908.

**TypeScript changes, each with Node's answers unchanged** (`npm test` and `--suite store` green):

| Was | Is | Why |
|---|---|---|
| `DONE_WORD_RE = new RegExp(`(?<!${PY_WORD_CLASS})(${pyCaseless(...)})(?!...)`, 'u')` and `.exec` | `pysem.pySearchWord(DONE_WORD_ALTERNATIVES, text)` (the same regex, built once per alternatives string) | ts2py compiles a pattern only when it is known at compile time; the adapter is store.py's `_DONE_WORD_RE`, which J89-1F and J89-2 swept the Node regex against |
| `private usage()` | `private usageLedger()` | `tokenledger.ts`'s `message.usage` (a plain object's property) is refused while any compiled class declares a method `usage`: a receiver's type is never a proven fact in ts2py, so the clash cannot be resolved by type (the orchestrator's first choice), and the private method was renamed |
| `(memo ??= usage())` | `{ if (memo === null) memo = usage(); return memo; }` | an assignment inside an expression is refused |
| `.filter(matchesMd)` | `.filter((name) => matchesMd(name))` | an adapter function as a callback would be called with the index and array too |
| `NOT_ONE_LINE.lastIndex = 0; NOT_ONE_LINE.exec(text); NOT_ONE_LINE.lastIndex = 0` (a `g` regex) | `NOT_ONE_LINE_UNIT.exec(text)` (the same class, no `g`, no `+`) | the subset models no `lastIndex`; the run's first unit is what `codepoint` reads either way. Found by running the compiled store (ts2py accepted the write and the runtime refused it); the write is now refused at compile time |
| the `Date.UTC` ordinal | `parseTs` (D1 above) | |

Node, medians of 11 per process over a 2,000-fact store, three processes each interleaved against
the build of `9e44aa5c` (old / new, the median of the three): `candidatesDone(30)` 35.74 / 35.05 ms
(-1.9%), `recall` 0.582 / 0.574 ms (-1.3%), `listFacts()` 34.09 / 34.45 ms (+1.1%), a refused
`save` (`notOneLine`) 10.9 / 10.8 us (-0.9%): every one within 5%.

**Ahead of J89-4b, found and not decided here.** The adapter rows make store.ts compile and a
scratch compile answer as Node does on saves, recall, lookup, `candidatesDone` and archived recall
over one store (identical trees and index file lists); J89-4b's suites will be the real test. Three
things it will meet: (1) store.ts reads `e.message` of a `PyOSError` (`skipped` reasons), and the
runtime refuses `message` on a Python exception (a Node fs error's message is not CPython's), so the
generated store needs the `OSError`'s CPython text there; (2) `parseFrontmatter` / `formatFact` are
the compiled codec's functions here, and the PyYAML fallback (#315's owner ruling) is J89-4b's to
route; (3) the pyfs adapters call CPython with the path as given (not the G2 `_os_char` policy), so a
lone-surrogate store root takes CPython's answers (`os.scandir` raises `UnicodeEncodeError`,
`Path.exists` answers false), not the Node answers `--suite store`'s `G3 as Node` rulings pin.

### The store (#316 G3 U2, J89-4b): generated, behind its shim

Since J89-4b `bantamkit.memory.store` runs code compiled from `runtime-ts/src/memory/store.ts`:
`_generated/store.py`, from the same ts2py call as G1, G2, the usage ledger and retrieval (the event
log now imports the compiled store's `.bantamkit` helpers from it). The hand-written module (2,635
lines at `5fc230c8`) is retired; `memory/store.py` is the shim. The orchestrator's three rulings on
J89-4's design questions are what it implements.

**1. The boundary.** The Python surface is unchanged: `Fact`, `Pool`, `SaveResult`, `ArchivedFact`,
`MergeResult` and `CompactResult` stay dataclasses of the values `yaml.safe_load` builds, and the
generated store keeps the codec's shape inside (dicts, `PyScalar`, `Map`s). The shim converts at
every crossing, both ways, checked: `_fact_in` / `_fact_out` through `factcodec.held_meta` /
`native_value`, `_pool_in` / `_pool_out` (a pool's lists are shared, its `df` / `segs` read as
read-only Maps). The modules not generated yet are untouched: `component`, `native`, `skills`,
`dream`, `hookadapter`, `mcpserver` and the hand-written hot and cold indexes call the same names
as before. `pick_hits` / `pooled_ranking` run the generated ranking over each layer's Python store
(a `_Resolver` per layer: `resolve` is the layer's own, the hit is that same `Fact` object) and the
Python scorer (`_Scorer` asks `scorer.column(Columns, vecs)`, so `queries_ref.py`'s hook on
`QueryScorer.column` still sees every column). The HotIndex <-> store cycle is the adapter's late
import (J89-4a), plus `HotIndex._of` for a caller that hands a store its own index
(`storage_ref.py`). A JS `TypeError` the generated store throws reaches a Python caller as the bare
`TypeError` the reference raised (`frontmatter scalar: links is an int` was the one case that
showed it).

The shim keeps these private names, each the generated method of the same job: `_facts`,
`_read_fact`, `_fact_paths`, `_listing`, `_fact_path`, `_index_line`, `_fact_text`, `_write_fact`,
`_rebuild_index`, `_check_index_budget`, `_after_write`, `_ensure_dirs`, `_present`, `_unwritable`,
`_reachable`, `_unreadable`, `_index_text`, `_indexed`, `_indexed_fact`, `_fact_named`,
`_probe_facts`, `_pool_indexed`, `_cold_synced`, `_use`, and the attributes `index_budget`, `k`,
`_today`, `_now`, `_index`, `_snapshot` (read through to the generated store, which reads them at
call time). **Retired: `_eviction_key` and `_staleness_key`** (store.ts ranks inside `compact`,
`byEviction`). One test reached one: `test_memory.py::test_the_eviction_rank_never_raises_on_a_hand_edited_type`
is rewritten against `compact` itself (five hand-edited types, `[1, 2]`, `{a: 1}`, `2026`, `null`,
`!!binary`, beside one `user` fact and room for one line: every weird one is archived and the `user`
fact kept). `test_archive_cli_…` / `test_restore_cli_prints_one_sentence_for_a_permission_error_at_the_move`
now refuse the move at `os.replace` (the `pyReplace` adapter; `Path.replace` is `os.replace`), not at
`Path.replace`. No other test changed.

**2. The PyYAML fallback stays** (#315's owner ruling). **J103-B1 (owner ruling R5) removed it:** see *J103-B1: the PyYAML fallback dropped*; what follows is the state before. The `parseFrontmatter` / `formatFact` adapters
are `factcodec.held_frontmatter` (`load_frontmatter` — the compiled codec, then PyYAML where it
refuses — converted to the codec's shape; a PyYAML refusal is a JS Error carrying PyYAML's `str(e)`,
which `readFact`'s catch turns into `malformed fact file <name>: <that>`, the reference's sentence;
a non-mapping is `frontmatter is not a mapping`) and `factcodec.held_fact_text` (`fact_text` over the
Python values the fact stands for, so a write is the bytes the reference wrote). A value the codec's
shape cannot hold as Python holds it is carried OPAQUE (`factcodec._Opaque`, a `PyScalar` whose
`text` is `str()` of the value and whose `<` names its Python type): a set, bytes, a tuple, a
collection met twice (written back as PyYAML's anchor and alias), a dict with a non-text key, and a
list or dict where the store prints the value (`name`, `description`, `type`, the stamps, the
lifecycle fields, a `links` item, a `metadata` value), so the index line still prints Python's
`['a', 'b']` and not JS's `a,b` (**J103-B3:** not for a READ `name` any more: a list or mapping `name` makes the file malformed on both runtimes). The #120 rulings and the malformed-message rulings are unchanged
(`--suite store`: none STALE).

**3. `snapshot()` stays Python-only**, hand-written in the shim on the generated `candidates` /
`indexed` (the row in *Where the two runtimes deliberately differ*). Its callers
(`component.Memory.batch`, `test_memory.py`, `test_memory_queries.py`, `queries_ref.py`) are unchanged.

**Python-side behaviour changes, all toward Node.** The two `G3 as Node` store-root rows (a NUL, a
lone U+D800) are closed: the generated store's file calls take the G2 path policy (`_store_path`),
so Python saves a lone-surrogate root at U+FFFD and answers a NUL root with the store's own
could-not-be-created sentence, as Node does (*Where the two runtimes deliberately differ*, the two
struck rows; `--suite store` 428 cases, 11 ruled, 0 failures: the two `ruling:` cases went STALE as
designed and nothing else did). A store root holding a surrogateescape code point (U+DC80) stays
ruled (G2 target-specific, permanent).

**TypeScript changes, each with Node's answers unchanged** (`npm test` 2460 pass / 0 fail, every
suite above green):

| Was | Is | Why |
|---|---|---|
| `e.message` of a `PyOSError` (the `skipped` reason); `error.strerror` in `unwritable` / `unreadable` | `pyfs.pyOSErrorText(e)` / `pyfs.pyOSErrorStrerror(e)` (new; Node: `e.message` / `e.strerror`) | a compiled read of a Python exception's `message` / `strerror` stays refused (a Node fs error spells both differently); these two are adapters onto CPython's `str(e)` / `e.strerror` |
| `tokens`: `text.toLowerCase().match(/[a-z0-9]+/g)` | the `[A-Za-z0-9]+` runs, each lowered; a text holding U+0130 or U+212A lowered with every other non-ASCII code point read as a space | `.toLowerCase()` of arbitrary text is refused by ts2py (55 code points CPython's tables and Node's map apart; the suite's fuzz met one). Swept: every code point 0..0x10FFFF in six contexts against the old body in Node (0 differences) and the generated function against the reference's `re.findall(r"[a-z0-9]+", text.lower())` in Python (7,998,784 inputs, 0 differences, 0 refusals). Node speed, interleaved medians of 31 rounds over the live store's 91 names and descriptions: 21.25 against 21.40 ms (-0.7%); the first spelling (one `replace` pass) measured +15.6% and was dropped |
| `if (!(OUTCOME_TYPES as …).includes(type))`, the same in `lint` | the test named in a `const`, then `if (!…)` | the proven `includes` lowers to `in`, and `not x in y` is the E713 ruff refuses; Node within 0.1% (25 rounds) |

**Writes stay safe** (property 4). The atomic write is the `pyWriteTextAtomic` adapter (store.py's
`_write_text_atomic`, statement for statement); `--suite store`'s EFBIG cases (`j65-6: #161 …`, `J89-1F
a fact write cut short by EFBIG`, `J89-1F a save whose index.md write is cut short`) pass on the generated
store. ENOSPC, measured in a 1 MiB Docker tmpfs (CPython 3.13 `j88rf-py3.13`, Node 22 `node:22-slim`):
60 saves, the filesystem filled to two free pages, a 61st save. Python generated, Python at `b3e570be`
and Node answer the same: `OSError [Errno 28] No space left on device` from the `index.md` write,
`index.md` byte for byte the 11,390 bytes it was, no temp left, the new fact file landed (61 files).
Concurrency: 4 Python and 4 Node processes saving 30 distinct facts each into one store and each
rewriting one shared name after every save: 240 + 1 fact files, none lost, none duplicated, no temp
left, every file parses, `index.md` 241 unique lines and equal to `index_text()`.

**Cost, measured (J89-4b, macOS arm64, CPython 3.12.13; n = 9 interleaved rounds, medians; before =
`b3e570be`, after = this tree; the store a copy of this repository's 91-fact `.bantamkit/memory`, HOME
a scratch directory).** Over 20% is flagged with its cause.

| Path | Before | After | |
|---|---|---|---|
| #204 bar: 5,000-fact recall p50 of 20 (bar 15 ms) | 6.31 ms | 8.14 ms | **+29.0%**, under the bar: `poolIndexed`'s stride-5 segment loop runs the general lowering (`_js_mul` / `_js_add` per run; J89-3's proven copy covers stride-1 loops only) |
| first recall over 5,000 facts (builds the index) | 909.8 ms | 914.9 ms | +0.6% |
| `_facts()` over 5,000 facts | 378.4 ms | 537.0 ms | **+41.9%**: `readFact` is general JS-semantics code, plus the codec-shape conversion each way (`held_meta`, `_fact_out`) |
| cold `import bantamkit.memory.store` | 126.9 ms | 126.7 ms | -0.2% |
| cold `import bantamkit.eventlog` (now imports the compiled store) | 121.0 ms | 123.4 ms | +2.0% |
| `recall` in a fresh process | 124.7 ms | 127.8 ms | +2.5% |
| `--hook` UserPromptSubmit, a process | 383.5 ms | 388.0 ms | +1.2% |
| `Memory.recall` (`memory_recall`), warm | 3.80 ms | 4.50 ms | +18.3% |
| `Memory.save_outcome` (`memory_save`) | 31.5 ms | 36.4 ms | +15.5% |
| `MemoryStore.recall`, warm, unstamped | 284 us | 639 us | **+124.9%**: `poolIndexed` (above) and the hit's `readFact` |
| `MemoryStore.recall`, warm, stamped | 1,048 us | 1,781 us | **+70.0%**: the same, under the ledger write |
| `lookup`, warm | 22.3 us | 29.7 us | **+33.6%**: the generated `indexed()` / `names()` path |
| `_facts()` / `list_facts()` / `index_text()`, 91 facts | 2.50 / 2.50 / 2.48 ms | 5.48 / 5.48 / 5.37 ms | **+119%**: `readFact` and the conversions, as at 5,000 |

Every process-level path (what a hook, a CLI call or a server start pays) is within 3%; the warm
per-call paths that read facts are not. The remedy is ts2py work (a counted-loop proof with a constant
stride, and typed fact fields), not a shim change.

**Gates.** `--suite store` 428 cases, 0 failures, 11 ruled (13 before); `--all` 23,133 cases, 0
failures, 193 ruled; the F4 byte comparison and the sha256 header each red once on a scratch copy
(`ts2py/committed/store.py`; `test_generated_module_names_the_typescript_on_disk[store.py]`).

### The native layer (#316 G3 U3, J89-5): generated, behind its shim

Since J89-5 `bantamkit.memory.native` runs `_generated/native.py`, compiled from
`runtime-ts/src/memory/native.ts` in the G1/G2/G3 call (it imports the compiled store). The
hand-written layer is retired; `memory/native.py` is the shim: `NativeStore` keeps its Python
surface (a `Path` root, `Fact` / `Pool` dataclasses through the store shim's `_fact_out` /
`_pool_out`, `index()` answering the hand-written `HotIndex`, `_indexed`, `_listing`, `_read`,
`_named`, and the Python-only no-op `snapshot()`). A host file is read by `divergence.parse_fact`
through the new `parseNative` adapter, the function the hand-written layer called. The layer is
read-only on both sides: a probe over six files (two facts, a `metadata.type` fact, a file with no
fences, a duplicate name, `MEMORY.md`) through `pool`, `resolve`, `lookup`, `candidates` and
`count` left every file's mode, mtime and sha256 unchanged on Python generated, Python at
`8693f406` and Node, and all three gave the same answers. (The native MIRROR on save is
`hookadapter._export_to_native`, not this module, and is not generated.)

ts2py: a type imported from a compiled module declares its data fields (`pool.facts`), and an
annotated arrow parameter declares its fields (tokenledger.ts's `(o: Omission) => o.count`, which
`NativeStore.count()` would otherwise refuse under J89-4a's clash ruling); `tools/ts2py/RULES.md`,
*J89-5 rules*. TS refactors, Node's answers unchanged (`npm test` 2460 pass / 0 fail): native.ts's
two `skipped?.push(...)` are `if (skipped != null) skipped.push(...)`, and the callback annotation.

**A fix found by generating it.** The adapter that restates a hand-written `BantamError` built a
SECOND `BantamError` class on each direct call, so a compiled `e instanceof BantamError` missed the
restated error and the generated `candidates` raised on a malformed host file instead of skipping it.
No case covered it; `--suite recall-strings` now has `native candidates past a malformed file and a
duplicate name` (agreeing, plus a per-side literal), red (exit 2) against the old adapter.

**Cost (J89-5, macOS arm64, CPython 3.12.13; n = 9 interleaved rounds, medians; before = `8693f406`,
after = this tree; the native directory a copy of this project's 211-file Claude Code auto-memory,
the project store a copy of the 91-fact `.bantamkit/memory`, HOME a scratch directory per side).**

| Path | Before | After | |
|---|---|---|---|
| `NativeStore.pool` (warm, indexed) | 331 us | 342 us | +3.2% |
| `pool` + `resolve` of the top rows | 925 us | 952 us | +2.9% |
| `lookup` | 217 us | 231 us | +6.2% |
| `candidates` (parses all 211 files) | 40.4 ms | 42.2 ms | +4.5% |
| `count` | 211 us | 714 us | **+238%**: native.ts lists by `readdirSync` and then `statSync`s every name (`isFile`), where the hand-written layer read `os.scandir`'s cached type; two adapter speedups (`py_join` memoised, a code-point sort without the comparator) took it from 2,128 us |
| layered `Memory.recall` (`memory_recall`, native layer last) | 14.0 ms | 14.7 ms | +5.1% |
| cold `import bantamkit.memory.native` | 136.3 ms | 139.8 ms | +2.6% |
| `--hook` UserPromptSubmit with the native layer, a process | 419.6 ms | 415.3 ms | -1.0% (output byte-identical, and equal to Node's) |

**Gates.** `--all` 23,136 cases, 0 failures, 193 ruled; the F4 byte comparison
(`ts2py/committed/native.py`) and the sha256 header
(`test_generated_module_names_the_typescript_on_disk[native.py]`) each red once on a scratch edit.

### The queries sidecar (#316 G3 U3, J89-5a): generated, behind its shim

Since J89-5a `bantamkit.memory.queries` runs `_generated/queries.py`, compiled from
`runtime-ts/src/memory/queries.ts` in the G1/G2/G3 call (it imports the compiled store and
retrieval). The hand-written module is retired; `memory/queries.py` is the shim and keeps every
name its callers use (`component`, `mcpserver`, the tests, `queries_ref.py`): the constants,
`sidecar_path` / `terms_path` answering `Path`, `read_sidecar` a dict, `layer_terms` a dict of
`(weights, length)` tuples (a cached row's flat list read first-wins, `+ 0.0`, as `CountsView`
reads it), `check_queries`, `fact_sha`, `write_entries` and `status_line`. `write_entries` restates
the TypeScript's `SidecarWriteError` as `OSError` with its message, which is what `component.py`
catches (a lone surrogate in a query was a `UnicodeEncodeError` before; both are caught there, and
the reply is the same `WRITE_FAILED` tail).

ts2py (`tools/ts2py/RULES.md`, *J89-5a rules*): a class no export names keeps its method names in
its own module, so `CountsView`'s `get` / `has` / `keys` do not turn every Map call of the other
ten modules into a run-time dispatch (the other modules refuse an instance at run time instead of
answering for it). The codec call's `factfile.py` is regenerated by the same rule (pyyaml.ts's
private `Emitter` no longer makes its `push` calls dispatch). Adapters: `parseJson`, `dumpJson`,
`encodeBasestringAscii` (CPython's `json`, with the int/float kind kept as tags), `sha16`,
`pyDecodeUtf8`, `fs.writeFileSync`, and `createHash('sha1')` over a Buffer; a seeded fuzz of
20,000 JSON texts against Node's `pyjson.ts` agreed with 0 differences. TS refactors, Node's
answers unchanged (`npm test` green): `SidecarWriteError`'s name is a class field; `CountsView`'s
parameter property is a declared field; `doc['facts']` is read through a binding annotated with a
JSON type (J89-4a's clash ruling stands); `[n, [dl, c]]` is `[n, row]`; `flatMap` a loop; the
merge builds a new Map instead of `Map.delete` (the sidecar's keys are written sorted); and the
write's error text is `pyOSErrorText(asPyOSError(e))`, CPython's `str(e)`, on both sides.

Writes are unchanged. A probe (umask 022 and 077) through `write_entries` (a first write into a
missing directory, a merge with a removal, a lone surrogate refused, a BOM-led sidecar replaced, an
unwritable directory) and `layer_terms` (the cache built, then read) left the same files, modes
(0o644 / 0o600) and sha256s, and no `.tmp`, on Python generated, Python at `2737c34e` and Node;
the one difference is the exception type above.

**A fix found by generating it.** `layer_terms` (every recall) read the sidecar through
`json.loads`, which raised `RecursionError` out of the recall on a sidecar holding an entry nested
20,000 lists deep; Node's `JSON.parse` path reads it and skips the entry. The generated module takes
Node's path (`_js_json_parse`, J88-2), so both rank as the same bed without the entry.
`--suite recall-queries` `sidecar/deep: ...` (7 prompts, python against node and against the bed
without the deep entry), red against the Python of `2737c34e` (the reference raised).

**Found, not ruled, not changed (reported to the orchestrator):** `read_sidecar` (`readSidecar`, the
`memory_queries` coverage and missing list, `bantamkit_status`) reads through `parseJson`, the port
of `json.loads`, and the two disagree on a deep sidecar. Nested 3,000 deep, Node's recursive
`parseJson` overflows its stack and reads the sidecar as malformed (`[]`), where CPython's
`json.loads` reads it (`{'a': ['ok']}`); nested 20,000 deep, Node answers `[]` and Python raises
`RecursionError`. Python at `2737c34e` and Python generated answer the same at every depth
(the adapter is `json.loads`), so generation neither made nor moved this difference; no case pins
it and no ruling chooses a side. **Ruled and closed by J89-5d** (below): past CPython's limit Python
takes Node's answer; between the two limits the difference is a ruled divergence.

**Cost (J89-5a, macOS arm64, CPython 3.12.13; n = 9 interleaved rounds, medians; before =
`2737c34e`, after = this tree; the store a copy of the project's 172-file `.bantamkit/memory` and
its real 7,142-byte sidecar, HOME and the index dir scratch per side).**

| Path | Before | After | |
|---|---|---|---|
| `layer_terms`, cache current | 135.2 us | 431.5 us | **+219%**: the cache's validation loop (every term's `isCount`, `typeof`, `Number.isInteger`) runs through the runtime's untyped helpers, where the hand-written loop was `type(x) is int`; and `JSON.parse` is `json.loads` with JS number hooks |
| `layer_terms`, cache rebuilt | 460.6 us | 1,240.9 us | **+169%**: as above, plus `dumpTerms` and the tokenizer's generated path |
| `read_sidecar` | 40.0 us | 149.2 us | **+273%**: `parseJson`'s tagged value is built for every node and walked by the generated loop |
| `check_queries` (5 queries) | 0.4 us | 9.9 us | **+2,544%**: the code-point count is a per-character loop and `forEach` a callback, where Python's was `len(x)` |
| `write_entries` (one entry merged) | 246.9 us | 486.1 us | **+97%**: tagging and untagging the document; `fs.writeFileSync`'s UTF-8 is one strict `encode` (a surrogate scan first cost 140 us of it) |
| `memory_queries` missing list | 1.1 ms | 1.3 ms | +13.2% |
| `memory_queries` write (one fact) | 598.8 us | 979.2 us | **+63.5%**: `write_entries` and `check_queries`, above |
| layered `Memory.recall` (`memory_recall`) | 3.0 ms | 3.3 ms | +9.7% |
| cold `import bantamkit.memory.queries`, a process | 116.7 ms | 115.3 ms | -1.2% |
| `--hook` UserPromptSubmit, a process | 410.0 ms | 415.5 ms | +1.3% (output byte-identical, and equal to Node's) |

Node, the same bed (n = 9, before = `2737c34e`'s `dist`): `layerTerms` cached +0.2%, rebuilt +2.4%,
`writeEntries` +1.4%, a removal +2.4%: the TS refactors move Node less than 5%.

**Gates.** `--all` 23,151 cases, 0 failures, 193 ruled (`--suite recall-queries` 464); the F4
byte comparison (`ts2py/committed/queries.py`) and the sha256 header
(`test_generated_module_names_the_typescript_on_disk[queries.py]`) each red once on a scratch edit.

### The layers (#316 G3 U3, J89-5b): generated, the config read kept on PyYAML

**Superseded in part by J103-B2 (below): the config read is generated too, PyYAML is gone from it.**

Since J89-5b `bantamkit.memory.layers` runs `_generated/layers.py`, compiled from
`runtime-ts/src/memory/layers.ts` in the G1/G2/G3 call (it imports the compiled store). The
hand-written module is retired; `memory/layers.py` is the shim and keeps every name its callers use
(`component`, `hookadapter`, `mcpreport`, `divergence`, `__main__`, the tests, `layers_ref.py`,
`g3_ref.py`): `PROJECT_STORE` a `Path`, `CONFIG_NAME`, `MEMORY_DIR_ENV`, `StoreBinding` (the
frozen dataclass, `fact_count` / `searched_from` snake_case, `Path` fields), `discover_project_store`
and `load_grants` answering `Path`s, `resolve_project_store`, `count_facts`, `tab_sentence` and
`_pinned_store`.

**The config is still read by PyYAML (the orchestrator's ruling on J89-5's stop, option b).** It
follows the owner's #315 ruling for fact files: generated, with PyYAML kept on the Python side.
layers.ts's own reader (`firstTokenTab`, `parseConfigDocument` and their helpers) moved byte for
byte into `runtime-ts/src/memory/grantconfig.ts`, which is not compiled; layers.ts imports the two
functions and ts2py resolves them to adapters that ARE `yaml.safe_load` (one load per text): the
tab mark read off PyYAML's own `ScannerError` as the reference's `_token_tab` read it, the document
converted to the `ConfigDocument` the generated validator reads, a `yaml.YAMLError` a JS Error with
`str(e)`. Every other rule of layers.ts is generated. Pathlib calls are adapters onto the same
pathlib calls (`tools/ts2py/RULES.md`, *J89-5b rules*). TS refactors, Node's answers unchanged
(`npm test` green, Node's `loadGrants` / `resolveProjectStore` / `discoverProjectStore` within
-0.9%..-0.4%, n = 9 against `32831cff`'s `dist`): the move; `data.entries` read through a local
`ConfigMapping` binding (J87-12); `e.strerror` as `pyOSErrorStrerror(e)` and the read failure as
`pyOSErrorText(e)` (J89-4b).

Python's answers are unchanged. A battery of 72 config documents (anchors, aliases, merge keys,
tags, directives, a second document, a document end, block and folded scalars, flow mappings and
sequences over lines, `\x` / `\u` / `\t` / `\0` escapes, a BOM, a NUL, impossible timestamps, a
5,000-digit int, nesting 1,000 and 3,000 deep) gave byte-identical `load_grants` answers on the
generated module and on the hand-written module at `32831cff` (exception types included).

**The config family, ruled (J89-5b).** J89-5's finding, `extra_stores: &a [g]` (Python grants
`<…>/.bantamkit/g`, Node refuses with `invalid memory config <path>: extra_stores must be a list of
paths`), is a deliberate difference by the same ruling, and the scan for others found 28 documents
whose OUTCOME differs (Python grants, Node refuses) and 13 where both refuse in different sentences
(or, for `"g\t"`, after reading a different path). All 41 are one family, a document outside the
port reader's language, and carry the three pins: the divergence row above, a `RULED: config
outside the reader's language — <document>` case each in `--suite recall-strings`, a non-ruled
`J89-5b outcome bit per side: <document>` companion each (each side's grant/refuse bit against a
literal), and per-side literals of every answer. Red once: a scratch-tree shim that refused the
anchored list with Node's sentence turned the ruling STALE and its companion and the Python literal
red (3 failures).

**Found, not ruled, not changed (reported to the orchestrator).** Seven documents are NOT this
family: CPython raises out of `load_grants` an exception it never caught, where Node grants or
refuses by name. An implicit timestamp PyYAML cannot construct (`k: 2001-02-30`, `2001-02-30: x`,
`k: 2001-02-03 25:00:00`: `ValueError`, and Node GRANTS), an int past CPython's 4,300-digit limit
(`ValueError`; Node grants), the same timestamp as a grant (`ValueError`; Node refuses), a decoded
NUL in a grant (`"a\0b"`: `ValueError` from `Path.resolve`; Node reads `a0b` and refuses it) and a
flow sequence 1,000 deep (`RecursionError`; Node refuses). Generation keeps Python's answer (the
`firstTokenTab` adapter raises such an exception outside the compiled `try`, as it left
`load_grants`). Each is pinned `ruling: UNRULED DIVERGENCE (J89-5b) load_grants — <document>` with
its outcome-bit companion and the per-side literals; no ruling chooses a side. **Ruled and closed by
J89-5d** (below): Python refuses each by name, and all seven joined the family.

**Cost (J89-5b, macOS arm64, CPython 3.12.13; n = 9 interleaved rounds, medians; before =
`32831cff`, after = this tree; the project store a copy of the 91-fact `.bantamkit/memory`, granted
a second copy through `config.yaml`, the walk starting two levels below it, HOME scratch).**

| Path | Before | After | |
|---|---|---|---|
| `discover_project_store` | 40.6 us | 42.5 us | +4.6% |
| `resolve_project_store` | 112.4 us | 118.9 us | +5.8% |
| `load_grants` (one grant) | 96.2 us | 110.9 us | +15.2%: the converted document and the generated validator's `_js_get` reads |
| `count_facts` (91 facts) | 68.1 us | 69.8 us | +2.5% |
| `Memory.layered` (project, grant, profile) | 321.7 us | 348.5 us | +8.3% |
| layered `Memory.recall` (`memory_recall`) | 7.55 ms | 7.16 ms | -5.3% |
| cold `import bantamkit.memory.layers` | 91.2 ms | 89.9 ms | -1.4% |
| `--hook` UserPromptSubmit, a process | 423.1 ms | 421.6 ms | -0.3% (output byte-identical, and equal to Node's) |

**An instrument followed the lever.** `divergence.writer_store_env_names` (the register of env
names the writer's store resolution reads, Python-only, off the MCP path) scanned `memory/*.py`;
once the shim no longer spells `BANTAMKIT_MEMORY_DIR` the scan found nothing and
`test_no_environment_variable_moves_the_writers_store_behind_this_resolvers_back` went red. It now
also scans the generated body of each memory shim (`from bantamkit._generated import <x> as`) and
treats a module's `__all__` strings as names, not env reads (`_generated/store.py` lists
`BANTAMKIT_GITIGNORE_TEXT`): the population is `{BANTAMKIT_MEMORY_DIR}` again, read from
`_generated/layers.py`, so a lever added to `layers.ts` is seen.

**Gates.** `--all` 23,250 cases, 0 failures, 241 ruled (`--suite recall-strings` 261, 50 ruled);
the F4 byte comparison (`ts2py/committed/layers.py`) and the sha256 header
(`test_generated_module_names_the_typescript_on_disk[layers.py]`) each red once on a scratch edit.

### The dream (#316 G3 U3, J89-5c): generated, behind its shim

Since J89-5c `bantamkit.memory.dream` runs `_generated/dream.py`, compiled from
`runtime-ts/src/memory/dream.ts` in the G1/G2/G3 call (it imports the compiled store). The
hand-written module is retired; `memory/dream.py` is the shim and keeps every name its callers use
(`component`, `memory/__init__`, `test_memory_dream.py`, `dream_ref.py`): `PROJECT_LAYER`,
`PROFILE_LAYER`, `SUPERSEDED_HEADING`, the frozen dataclasses `DateHit`, `Superseded`, `DreamMerge`,
`SimilarPair` and `DreamResult` (with `over_budget`, `changes`, `superseded`) holding Python values,
and `collapse`, `block_key`, `split_blocks`, `claim_slot`, `union_keywords`, `absolutise`,
`merge_descriptions`, `merge_links`, `merge_bodies`, `dream`. Values cross through the codec
(`held_values` / `native_value`), the stores as the generated store each `MemoryStore` wraps, and a
JS `TypeError` / `AttributeError` the generated pass throws reaches a caller as the bare Python
exception the reference raised, with its text. The private helpers (`_resolve`, `_consume`,
`_size`, `_rebuild_if_present`, the compiled patterns) had no caller outside the module and are gone.

**The patterns are CPython's own.** Every pattern dream.ts built at run time from `pysem`'s CPython
classes under the `u` flag (`RELATIVE`, `UNRESOLVED`, `STAMPED`, `BULLET`, `SLOT`, `\s+`) moved byte
for byte into `runtime-ts/src/memory/dreamre.ts`, which is not compiled, with `pyIntDigits` and
`formatFixed3`; each is a port of a `dream.py` pattern or call, so ts2py reaches it through an
adapter that runs that CPython pattern or call (`tools/ts2py/RULES.md`, *J89-5c rules*). Every other
rule of dream.ts is generated. TS refactors, Node's answers unchanged (180,014 calls of dream.js's
exported functions over a seeded corpus, 053569d5's `dist` against this tree's: 0 differences;
`npm test` green): the move (the relative scan hands back each match's `lead` and a `tail`, so no
string position crosses the seam, and its count group is `digits`); `SUBJECT_OK` without its no-op
`u`; `flatMap` a loop; `pyHashKey` in an inline arrow; `store.internals()` destructured into locals
(a property call of a name a compiled class declares is dispatched, and refused on a plain object).
One runtime extension: `s.split(re)` (G3-29), which `splitBlocks` needs.

**Python's answers are unchanged but for the ruling.** The day-table lookup is dream.ts's, so a
matched spelling that is not a key (`tonıght`, `TONİGHT`, `yeſterday`) is reported unresolved where
the hand-written `_resolve` raised `KeyError`: the orchestrator's ruling on J89-5 (node is right).
The J89-2 UNRULED case went STALE by design and is an agreeing case with per-side literals, joined by
U+0130 and `yeſterday` (U+017F, the same lookup, never pinned before); red against 053569d5's python
(6 failures). The write probe below and every `--suite dream` scenario (plan and both trees) are
otherwise byte-identical to the hand-written module.

**Found, not ruled, not changed (reported to the orchestrator).** Two counts `int()` and node's
`pyIntDigits` read differently, the same before and after generation (the compiled dream reaches
`int()` through the adapter): a digit of U+1D7D8..U+1D7FF (four ten-digit Nd blocks that follow the
bold digits; node's walk back to the block's zero stops nine codepoints down and reads every one as
9: `𝟘 days ago` is 2026-08-28 on node and 2026-09-06 on python), and a count of more than 4,300
digits (`int()` raises `ValueError` out of `dream()`; node reports the term unresolved). Each is
pinned `ruling: UNRULED DIVERGENCE absolutise: …` with a literal per side in `--suite dream`; no
ruling chooses a side. **Ruled and closed by J89-5d** (below): Node's digit fixed, Python's limit
case answers Node's. UCD skew (a Unicode 16 assignment such as U+10D40, an Nd digit and a word
character to Node's ICU and unassigned to CPython 3.12) moves `\b`, `\d` and `lower()` as the
`candidates_done` row above describes; it is unchanged by generation.

**Writes (J89-5c probe, both sides).** One bed (an identical pair, a diverged pair with a slot
contradiction, mtimes and modes 0640 / 0600 / 0604, keywords and an extra key, a project-only fact
with relative dates, a profile-only fact, a project `index.md` and none in the profile) applied
with `dry_run=False` under umask 022 by 053569d5's python, this tree's python and Node: the three
trees are identical file for file, byte for byte and mode for mode (the profile copies moved to
`archive/` keeping 0604 and 0600, the survivors rewritten 0644 through the atomic write, the
profile store still without an `index.md`).

**Cost (J89-5c, macOS arm64, CPython 3.12.13, Node v26.13.0; n = 9 interleaved rounds, medians;
before = `053569d5`, after = this tree; the project store a copy of the repository's
`.bantamkit/memory`, the profile a copy of `~/.bantamkit/memory`, 313 files, HOME scratch).**

| Path | Before | After | |
|---|---|---|---|
| cold `import bantamkit.memory.dream` | 91.4 ms | 92.2 ms | +0.9% |
| `absolutise` (a 9-term body) | 38.7 us | 165.9 us | **+329%**: dream.ts's day arithmetic (`isoFromOrdinal` walks the years of a 400-year cycle) compiled, in place of CPython's C `date + timedelta`; ~14 us a term |
| `merge_bodies` | 77.3 us | 120.4 us | **+56%**: the compiled `splitBlocks` / `claimSlot` / `blockKey` through the runtime's UTF-16 helpers and the adapter's dicts, in place of three `re` calls |
| `claim_slot` | 1.41 us | 2.60 us | **+85%**: the same |
| `dream` dry run (the two stores) | 398.9 ms | 334.7 ms | -16.1% |
| `memory_dream` (`Memory.layered(...).dream_outcome(True)`) | 398.5 ms | 332.8 ms | -16.5% |
| `--hook` UserPromptSubmit, a process | 377.6 ms | 372.8 ms | -1.3% (output identical) |
| Node `absolutise` / `dream` dry run / import | 5.37 us / 45.1 ms / 9.68 ms | 5.37 us / 45.2 ms / 9.71 ms | +0.0% / +0.3% / +0.3% |
| Node `mergeBodies` / `claimSlot` | 36.5 us / 0.633 us | 30.6 us / 0.409 us | -16.3% / -35.4% (faster; cause not isolated: the `u`-less `SUBJECT_OK` alone measured equal) |

The user path is faster: the pass is dominated by the generated store's reads, and the per-call
regressions above are microseconds a fact.

**Gates.** The F4 byte comparison (`ts2py/committed/dream.py`) and the sha256 header
(`test_generated_module_names_the_typescript_on_disk[dream.py]`) each red once on a scratch edit.
`--all` 23,263 cases, 0 failures, 242 ruled (`--suite dream` 148, 2 ruled). The repo map's own
test over this package (`test_repomap.py`, `repomap.test.mjs`) focused `memory/dream.py` and
expected `memory/store.py` in its top three; the shim imports the codec's converters too, so
`memory/factcodec.py` ranks first and `memory/store.py` sixth, and both tests say so.

### Three crashes ruled, and a digit fixed (#316 G3, J89-5d)

The orchestrator ruled the three findings J89-5a, J89-5b and J89-5c left unruled. The rule for all
three: **a crash is a bug**, so where CPython raised out of a user path, Python takes Node's answer.
Generation is not involved, and the generated modules are unchanged. Every Python change is an
adapter in `tools/ts2py-bantamkit/adapters.py`, written out as `_generated/_ts2py_adapters.py`.

**The queries sidecar, nested.** `parse_json` (the `parseJson` adapter, which reads the sidecar
for `readSidecar` and for the merge in `writeEntries`) now answers `json.loads`'s `RecursionError`
with the RangeError `Maximum call stack size exceeded`, which is what Node's recursive `parseJson`
throws. The compiled `catch` sees that error, so the sidecar is malformed on both sides.
- Python's coverage, missing list, write and status no longer raise on a sidecar nested 20,000 or
  100,000 deep. They answer as the bed with no project sidecar, and a write replaces the sidecar.
- Between the two limits, the two sides differ by ruling. Node's limit is 1,562 cold and 6,902
  optimised; CPython's is 9,994. See the divergence row above, pinned at 8,500.
  **Superseded by J89-5e** (below): CPython's limit is 9,994 only on 3.12 and 3.13, so Python now
  reads to a fixed 512 and the ruled band is 512 to Node's stack, pinned at 513; 8,500 agrees.

**The scan for the same shape (rule 3)** was a probe of both sides at 3,000, 8,500 and 100,000 deep:
- **The term cache** (`cached`, `JSON.parse`) agreed on a deep entry, a deep row and a deep extra
  key: same rows, same cache bytes after.
- **The usage ledger** (`LogSegment._load`, `JSON.parse`) agreed with deep values in `keywords`,
  `weight`, `last`, `ts`, a stray key and a whole line. `weights`, `last_used_map`, `census`,
  `keywords_copy` and the fold were identical; the fold keeps a deep save line as it was read.
- **The pricing table** (`decodePriceJson`) agreed on a deep `note` and on a deep token-class rate:
  same `PriceTableError`. Its validation looks only one level down.
- **The event log** and **the store** have no JSON read in their generated modules. The event log
  writes `number | boolean | string` details. The store stringifies `[file, mtime_ns, size]`.
- **The token ledger and the log segment** are pinned at 100,000 deep by J88-2.

Each `JSON.parse` lowering, `_js_json_parse`, reads any depth without recursing, as V8 does (J88-2).
`parseJson` was the only recursive JSON read on a user path. Nothing found fits neither rule.

**The grants config: seven crashes are now refusals.** `yaml.safe_load` raised a `ValueError` for a
scalar PyYAML resolves but cannot construct, and a `RecursionError` past CPython's limit. The
`firstTokenTab` adapter now holds that error instead of raising it out of `loadGrants`.
`parseConfigDocument` then throws it as a JS Error, which the compiled `catch` turns into
`invalid memory config <path>: <reason>`. The reasons:
- CPython's own `str(e)` for a scalar that cannot be constructed, for example
  `day is out of range for month`;
- `the document is nested too deeply to read` past CPython's limit;
- `extra_stores must be a list of paths` for a NUL that PyYAML decoded into a grant. A path holding
  NUL names nothing, so the item is not a path. Before, `Path.resolve` raised `ValueError`.

The seven rows of `--suite recall-strings` are now in the family (48 documents) with its three
pins. Against 053569d5's Python, each of the seven outcome-bit companions and the Python literal
went red: 8 failures. A raw NUL in the YAML text is unchanged: it is still the both-refuse row.

**The dream's counts.**
- **Node's `pyIntDigits` was wrong.** It walked back at most nine code points to a block's zero.
  U+1D7CE..U+1D7FF is five ten-digit blocks back to back, so every digit of the last four blocks
  read as 9 (36 of 40 wrongly). It now reads a digit's distance from the start of its run of `Nd`
  code points, modulo ten. Swept over every code point CPython 3.12's `int()` accepts (680): 0
  differences. The sweep is a case in `--suite dream`; against a4321fdf's Node, it named the 36.
- **Python raised on long counts.** A count of more than 4,300 digits raised `ValueError` out of
  `dream()`. The `pyIntDigits` adapter now reads such a run as Node does: leading zeros dropped,
  and infinity past 400 digits. CPython's limit is left where it is.
  - So 4,301 nines is unresolved on both sides.
  - A zero-padded 4,301-digit `…03 days ago` resolves to three days on both sides.

The two UNRULED cases are now agreeing `J89-5d absolutise: …` cases, with a per-side literal each,
and a second mathematical spelling and the padded count are added. Against a4321fdf, nine cases
went red, on Node and on Python.

**Red once, each, in a scratch worktree with this change's suites.**
- `--suite recall-queries` against 32831cff's `runtime-py/src` stopped on the reference's
  `RecursionError` (exit 2).
- `--suite recall-strings` against 053569d5's: 8 failures.
- `--suite dream` against a4321fdf's `runtime-py/src` and `dreamre.ts`: 9 failures.

**Gates.** `--all` 23,289 cases, 0 failures, 241 ruled (242 before: the two dream rulings became agreeing
cases, and the nested-sidecar ruling was added). By suite: `--suite recall-queries` 482 (1 ruled),
`--suite recall-strings` 261 (50 ruled), `--suite dream` 156 (0 ruled), `--suite ts2py` 464,
`--suite store` 428, `--suite recall-usage` 256, `--suite eventlog` 131 and `--suite wire` 712, each
with 0 failures. ts2py `cargo test`: 87 passed (`j89_5b_layers_adapters_answer_like_the_reference`
now holds the held error, the two refusals and the NUL item); clippy (`-D warnings`) and fmt are
clean. `npm test`: 2,460 passed, 0 failed, 47 skipped. Full pytest: 5,335 passed, 0 failed. ruff is
clean.


### The nested sidecar on every supported CPython (#316 G3, J89-5e)

J89-5d ruled the band between Node's stack and CPython's `json.loads` limit at 8,500, measured on
3.12. The orchestrator probed 3.11, the supported floor: there `json.loads` of an array 8,500 deep
raises `RecursionError`, so Python answered `[]` as Node does and the ruled case went stale, and
between ~980 and Node's cold 1,562 the band ran the other way, unpinned. **Ruled (J89-5e): Python's
answer must not depend on the CPython version or its recursion limit.**

**Measured** (Docker, `python:3.11-slim`, `python:3.12-slim`, `python:3.13-slim`, `python:3.14-slim`,
default recursion limit 1,000; a binary search over `json.loads('[' * n + ']' * n)`):

| CPython | top level | 50 / 100 / 200 / 400 frames deeper | inside `parse_json` on the MCP path |
|---|---|---|---|
| 3.11.18 | 991 | 941 / 891 / 791 / 591 | 979 (978 one frame deeper) |
| 3.12.16 | 9,997 | 9,997 | 9,993 |
| 3.13.18 | 9,998 | 9,998 | 9,994 |
| 3.14.10 | none (20,000, the probe's ceiling) | | |

The MCP path is the real server under the real SDK (`memory_save`, `memory_queries` coverage and
write, `memory_recall`, `bantamkit_status`): `parse_json` runs 14-15 frames deep in the AnyIO worker
thread. The hook path (`--hook` UserPromptSubmit, SessionStart, Stop) is as shallow (981, on a local
3.11.15).

**The change.** `parse_json` (the `parseJson` adapter) reads at most 512 deep
(`_PARSE_JSON_DEPTH`), counted as `JSON.parse` nests: each array or object one level, the outermost
included. Past it, the RangeError `Maximum call stack size exceeded`, which the compiled `catch`
sees, so the sidecar is malformed. 512 is below every supported CPython's limit, with more than 450
frames to spare on 3.11, where the real paths use 15. The depth is found by `_json_too_deep`, a non-recursive
scan of the brackets outside strings; the 513th opener counts only when `json.loads` of the text
before it stops there with `Expecting value` (a well-formed prefix wanting a value), so a text
malformed earlier keeps `json.loads`'s own refusal, as a recursive descent would give it. A text
with no more than 512 brackets is not scanned. `RecursionError` stays mapped to the same RangeError
as the backstop, and the recursion limit is not touched.
- Checked against an oracle: CPython 3.11's `json.loads` with the recursion limit set so it reads
  exactly 512 deep, over 20,000 seeded texts nested around 512 in arrays and objects, with random
  corruptions. 0 differences in outcome (read, refused, too deep), but for 31 texts where 3.11 itself
  raised `RecursionError` while building a decode error within two frames of its limit: each is
  malformed no deeper than 512, and `parse_json` refuses it with `json.loads`'s message.
- The outcome of 20,000 more seeded texts (trailing commas included) hashes the same on 3.11, 3.12
  and 3.13.
- A 1.8 MB sidecar of 3,000 facts scans in 13 ms (its `json.loads` is 3 ms).
- `cargo test`: `j89_5e_parse_json_reads_a_fixed_depth` pins 512 and 513 in arrays and in objects,
  brackets inside strings, refusals before the deep opener, and the same answers with the recursion
  limit lowered to 600.

**The cases** (`--suite recall-queries`): the ruling moved to 513, the first depth past Python's
(`ruling: sidecar/nested — read of a sidecar nested 513 deep (between python's limit of 512 and
node's stack)`, in lists and in objects), with its per-side literals; new agreeing cases at 512 in
lists and in objects, where both read, with per-side literals; 8,500 joined 20,000 and 100,000 as
agreeing (both read it as no sidecar). Depth now means the whole document's, the sidecar's own
three objects included. Against 8539b384's `runtime-py/src` (a scratch worktree, this suite): 4
failures on 3.12 (the stale ruling, the Python literal at 513, and 8,500 now agreeing) and 2 on
3.11 (the stale ruling and the Python literal at 513). With this change the suite passes with a
3.11, a 3.12 and a 3.13 reference interpreter (`--python`, venvs made by `uv` with the repo venv's
pinned versions).

**The other JSON reads J89-5d scanned do not take the limit.** The term cache (`cached`), the usage
ledger and the log segment (`LogSegment`), the token ledger and the pricing table all read through
`_js_json_parse`, the `JSON.parse` lowering: it catches `RecursionError` and rereads without
recursing (J88-2), so its answer is an unlimited read on every CPython, as V8's `JSON.parse` is.
Applying 512 there would make a divergence where there is none. `--suite recall-usage`,
`tokenledger`, `storage-log`, `pricing` and `eventlog` pass with 3.11 and 3.13 reference
interpreters too.

**Gates.** `--all` 23,298 cases, 0 failures, 241 ruled (23,289 before: nine cases added, and the
one ruling moved from 8,500 to 513). By suite: `--suite recall-queries` 491 (1 ruled),
`--suite recall-usage` 256, `--suite ts2py` 464 and `--suite wire` 712, each with 0 failures.
ts2py `cargo test`: 88 passed; clippy (`-D warnings`) and fmt are clean. `npm test`: 2,460 passed, 0
failed, 47 skipped. Full pytest: 5,335 passed, 0 failed. ruff is clean.

**Left open (found, not changed here).** The same version dependence is outside the generated
modules. The hand-written `json.loads` / `parseJson` pairs (`hookadapter`, `hostinstall`,
`skillfile`, `client`, `mcpreport`, `contract`) still read to CPython's own depth. A transcript line
1,200 deep makes `hookadapter._previous_prompt` answer `''` on 3.11 and `'first prompt'` on 3.12,
3.13 and Node. CPython 3.13 also changed `json.loads`'s refusal for a trailing comma (`Illegal
trailing comma before end of object: … (char 6)` where 3.11 and 3.12 say `Expecting property name
enclosed in double quotes: … (char 7)`), so `parse_json`'s message moves with the version. (Closed
by J90-P8F: every `json.loads` in the package, the adapter's included, now raises 3.12's sentence;
see *CPython 3.13 and 3.14 answer 3.12's answers*.) The
sidecar's bare `catch` cannot see it, but `j89_5a_queries_adapters_answer_like_node` fails with
`TS2PY_PYTHON` set to 3.13. PyYAML's depth for the grants config does not move with the version
(492 nested flow sequences at the top level on 3.11, 3.12 and 3.13), but it does move with the
caller's stack.

### One fixed JSON depth (#316 J103-A3: F11, P6, U7 / D16)

J89-5e gave the generated Python's `parse_json` a depth of its own, 512, because CPython's moves
with the version; Node's `parseJson` kept its stack, and the checkpoint, the update record and the
package index's answer kept whatever their parser reached (J102-A F11, P6; J102 U7, D16). J103-A3
writes the one limit once, in TypeScript, and every reader below answers past it the same way on
the pure build, the compiled build, every CPython and Node.

- `runtime-ts/src/jsondepth.ts`: `PARSE_JSON_DEPTH = 512` and `nestedDeeperThan(text, limit)`, the
  D12 bracket scan outside strings that hostinstall's prescan uses (a backslash skips the next
  unit). **Compiled since J103-AX (J103-AR M5)** to `_generated/jsondepth.py`, in the G1-G9 call:
  J103-A3 left it two adapter rows, the constant spelled again as the `parse_json` adapter's
  `_PARSE_JSON_DEPTH` and the scan written twice (`nested_deeper_than`, "a bracket count in C
  first" for speed). Both rows and the twin are gone; the `parse_json` adapter reads
  `PARSE_JSON_DEPTH` from the generated module (`_parse_json_depth()`). The speed is in the
  TypeScript: `split('[').length` compiles to `str.count`, so a text with no more openers than the
  limit (every checkpoint measured: 27-91) is answered in C, and past that one regex replace drops
  the strings and every other unit and only the brackets are walked. Fuzzed against J103-A3's
  character walk on Node (300,008 texts and limits, 0 differ, `j103-ax/scripts/jdfuzz.mjs`) and the
  generated Python against Node over the same set.
  512 is below every budget measured: 3.11 about 978 on the MCP path, 3.12 and 3.13 about 9,994,
  3.14 none, the compiled build two or three below the pure one, Node 1,562 cold.
- **F11, the sidecar.** Node's `parseJson` throws its stack RangeError at the 513th opener, as the
  adapter does (`jsonTooDeep`, a port of `_json_too_deep`, run before the descent so the descent's
  frames and so `parseJsonHostDepth`'s stack depth do not change: 1,562 cold, 6,896 warm, against
  1,562 / 6,904 at the base, measured), so a sidecar nested 513 deep is malformed on both (the J89-5d
  / J89-5e ruling at 513 is closed). The other generated callers of `parseJson` move with it on
  Node, toward the Python answer they already had: the hook's previous-prompt transcript line
  (`hookadapter`), the retention line (`storage/tiers`) and the skill catalogue's state
  (`parseJsonJs`). The hand-written Node readers that were never bounded (`client.ts`,
  `contract.ts` `schemaError`, `hostinstallseams.ts`, `mcpreportseams.ts`, `mcp/pyargs.ts`,
  `mcp/transport.ts`, `mcp/server.ts`) read through `parseJsonHostDepth` and do not move.
- **F11, the checkpoint.** `readValid` refuses a checkpoint nested more than 512 levels before any
  parser sees it, with `checkpoint is nested too deeply (more than 512 levels), so this refuses to
  read it` (`CHECKPOINT_TOO_DEEP`), for `status`, `clock_in`, `clock_out` and the plan; nothing is
  written. It was RecursionError on 3.11-3.13 past their budgets, a schema refusal on 3.14, and
  RangeError on Node (J93-2's ruling, closed).
- **U7 / D16, the update record and the index answer.** `loadRecord` answers `unreadable`, and
  `latestFromIndexPayload` refuses as not JSON, for a text nested more than 512 levels, before the
  parse (U4's 9,997 is lowered to 512; `updateseams.ts` loses its own scan). The compiled build's
  window at 9,995-9,997 (D16) no longer exists: both builds refuse from 513.

**P6, measured** (macOS arm64; each interpreter ran the generated modules of this tree and of its
base, ebd8ae65, with the package `__init__` skipped, since this machine has no offline wheel of
`rpds` (jsonschema's) for 3.11, 3.13 or 3.14; uv's 3.11.15, mise's 3.12.13, Homebrew's 3.13.18 and
3.14.10; `[`*n* `]`*n*, the checkpoint and the record one level deeper by their own object):

| reader | after J103-A3, every interpreter | before (ebd8ae65) |
|---|---|---|
| `parse_json` (the sidecar) | 512 read; 513, 1,000, 9,996, 20,000, 100,000 the RangeError | the same (J89-5e) |
| checkpoint `status` | 513 and deeper: the one sentence; 512 the schema's answer on 3.12 (unmeasured below the limit on 3.11, 3.13, 3.14: the schema needs `rpds`) | 3.11 RecursionError from 1,000; 3.12 the schema's answer to 9,996, RecursionError at 20,000; 3.13 RecursionError at 20,000 |
| update record | 512 read; 513 and deeper `unreadable` | 3.11 `unreadable` from 1,000; 3.12, 3.13 and 3.14 read at 9,996, `unreadable` at 20,000 |
| index answer | 512 parsed (`not a version` for a bare list); 513 and deeper `not JSON` | 3.11 `not JSON` from 1,000; 3.12 and 3.13 `not a version` to 9,996, `not JSON` at 20,000; 3.14 `not a version` at every depth |
| stdlib `json.loads`, for reference | 3.11 raises at 1,000; 3.12, 3.13 read 9,996 and raise at 20,000; 3.14 reads 100,000 | |

Pinned: `--suite recall-queries` (the F11 sidecar cases at 512 and 513), `--suite shiftwork`
(`settled/checkpoint-nested-*`), `--suite updatecheck` (records nested 512, 513 and 5,000 levels;
`update/index nested 512|513|9996|100000 levels`), `runtime-ts/test/jsondepth.test.mjs`, the
F11 tests in `test/shiftwork.test.mjs` and `runtime-py/tests/test_shiftwork.py`, and the U7 tests
in `test/updatecheck.test.mjs`, `test_updatecheck.py` and `test_selfupdate_seams.py`.

**J103-AY (J103-AR M6): the readers A3 left at the host's depth.** The hand-written readers above
that kept `parseJsonHostDepth` (and their Python twins, which kept `json.loads`) now check
`nestedDeeperThan(text, PARSE_JSON_DEPTH)` before they parse, and refuse in one sentence built by
`jsondepth.nestedTooDeeply(what)` (`<what> is nested too deeply (more than 512 levels), so this
refuses to read it`; the checkpoint's `CHECKPOINT_TOO_DEEP` is `nestedTooDeeply('checkpoint')`):
the MCP transport (`-32700`, the frame is not read), a tool argument spelled as a JSON string (it
stays a string), the LLM client (`chat response`), `extractJson` / `schemaError` (`output`), the
MCP report's host and event lines (unparsable), the shiftwork ledger (skipped like junk) and the
tool assets (`tool asset <path>`; clock-out then gives its unreadable-shape refusal, a driver
decision). And the port's transport answers `-32600` for a frame the reference's SDK cannot read
because pydantic-core's parser refuses a value inside more than 200 containers (measured on
pydantic-core 2.50.5: 201 nested `[]` read, 202 refused; 200 nested `[1]` read, 201 refused;
`SDK_READER_DEPTH` in `mcp/transport.ts`); the port read such frames, and the reference's
`refusal_for` already answered them `-32600`. Measured on c9255c8a over 12,144 calls (depths
1-20,000 cold and warm, the pure build and Node; `j103-ay/m6`): 1,401 differed, 0 now; the wire
probe over the same depths: only `initialize`'s ruled key order differs. `parseJsonHostDepth` itself
is unchanged and still parses for these readers once the check has passed; `hostinstallseams.ts`
keeps D12's 988.

### J103-AY: one answer for every declared XML encoding (#316, J103-AR M3)

J103-AR swept 35 labels an XML declaration can name through `extract` and found most answered
differently, and many escaped: pyexpat's unknown-encoding handler raised `ValueError("multi-byte
encodings are not supported")` or `LookupError`, Node's `TextDecoder` `LookupError` for every name
that is not a WHATWG label. J103-AY makes one rule, on both packages (driver decisions, CHANGELOG
entry 168; the owner may overturn any):

1. Expat's own names (`UTF-8`, `UTF-16`, `UTF-16LE`, `UTF-16BE`, `ISO-8859-1`, `US-ASCII`, any
   case) are read by expat on the reference, as before.
2. G8 DX5 / DX6's labels are decoded as the port's `TextDecoder` decodes them
   (`PORT_DECODED_XML_LABELS`, `_doc_xml_as_port_reads`), now with GB18030 and every EUC-KR label
   (Python: `gb18030`, `euc_kr`, the nearer of `euc_kr` and `cp949`).
3. Otherwise the frozen CPython 3.12 registry names the codec (`pyCodecModule` /
   `stdlib312.codec_module`), so the answer no longer moves with the CPython version: UTF-8 under
   any name is strict UTF-8 (pyexpat read `utf8`, `u8`, `utf-8-sig` one byte at a time, an
   accident); a true byte map pyexpat accepts (`XML_EXPAT_CODECS`, generated by
   `scripts/charsets-table.py` from `SINGLE_BYTE_TABLES` and a probe of expat 2.6.3) is read
   through CPython's map, a byte with no character being not well-formed.
4. Every other name is `XmlEncodingError`, which `parsePart` words as `<file> is a zip but its
   <member> declares the encoding <label>, which this reader does not read`, and an optional
   rels or styles part skips as a broken one does: a name no codec answers to, a multi-byte
   codec, a stateful or transform codec whose one-call decode happened to be 256 characters
   (`hz`, `iso2022_jp*`, `charmap`, `raw_unicode_escape`, `unicode_escape`: no byte map describes
   them), a map expat rejects (the EBCDIC pages, `cp864`, `mac_arabic`, `mac_farsi`), `utf-7`,
   UTF-16 / UTF-32 under a name that is not expat's own, `mbcs` / `oem`, and a WHATWG-only label.

The Python half decodes the names of rule 2 and the UTF-8 aliases itself and hands expat
characters (the port's `XmlWidth`: `unit` 0, not `converted`); a byte map of rule 3 that the
running CPython resolves to the same codec is left to pyexpat, which builds the same map, so
expat converts it as before and its 1,024-byte default-handler chunks (J103-A4, U6 (e)) still
apply on both (`converted`, `unit` 1). A first cut decoded those too and moved 252 of A4's
206,327 seam calls on both sides at once (an `&` 1,024 bytes into a literal, refused before,
read after); `test_a_byte_map_expat_converts_keeps_its_chunked_literals` holds the old answer. Measured on
c9255c8a over 2,004 workbooks (`j103-ay/m3`: 668 labels, three bodies): 1,301 answers differed, 645
escaped on Python and 1,156 on Node; none differs or escapes now. Residue, pinned UNRULED (job E2):
the GB18030 and EUC-KR tables still read some sequences apart (`j103ay-xml-decl-*-residue.xlsx`;
EUC-KR 8,831 of 66,048 one- and two-byte sequences, mostly Node reading a lone byte `euc_kr`
refuses). `iso-2022-jp`, which Node read, is refused on both until a stateful decoder is compared
(job E2).

### Lowercase and digits on every supported CPython (#316 G3, J89-7)

J89-R found two things that moved with the interpreter's Unicode table.

**Lowercase (F1, fixed).** `blockKey`, `claimSlot` and `mergeDescriptions` key on
`.toLowerCase()`. ts2py's runtime helper raised `TypeError` on any U+03A3 and on 55 code points.
So on a fact present in both layers, a body, claim or description in ordinary Greek made Python's
`memory_dream` fail, and the Stop hook's dream child exit 1 (and spawn again on every Stop). Main's
Python and Node merged it, with the same bytes. The helper (`tools/ts2py/python/ts2py/runtime.py`) now
answers as Node 26.13 does, measured over every code point on CPython 3.11, 3.12, 3.13 and 3.14:
- **The 55 code points.** CPython 3.11 to 3.13 have no lowercase for any of them (`Cn` there; 28 on
  3.14). Each maps one code point to one code point in Node. The helper maps them to Node's answer
  first, then calls `str.lower()`. Every single code point matches Node, with 0 refused.
- **Final sigma.** J89-7 still lowered U+03A3 with `str.lower()` and raised when the walk out
  from it reached a code point CPython has as `Cn`, or U+0295, or U+1171E. J89-R2 found that
  refused far more than it had to: `ΓΕΙΑ ΣΑΣ🫩` (U+1FAE9, Unicode 16) in both layers made Python's
  dream raise on 3.11 to 3.13 (`🩷`, U+1FA77, on 3.11), where Node merged and both would pick `ς`.
  Since J89-7b the helper lowers each U+03A3 itself, by Unicode's Final_Sigma walk, and never
  refuses. The walk skips Case_Ignorable code points and asks whether the first other one is
  Cased. For the code points the two tables classify apart, it uses Node's class, embedded as
  ranges (`_JS_SIGMA_NODE`). Everywhere else it uses CPython's own, read back off `str.lower()`.
  J89-7b's sweep probed every code point in both walk directions, against Node 26.13. The two
  tables classify 307 apart on 3.11, 196 on 3.12 and 3.13, and 100 on 3.14, each set inside
  3.11's. Every one is `Cn` to CPython but U+0295 and U+1171E. Both sides walk symmetrically
  everywhere. Embedding Node's class answers all inputs; keying a refusal on
  `unicodedata.unidata_version` would still refuse those 307 (or 196, or 100).

So `ΣΟΦΟΣ`, `ΟΔΟΣ 🫨` and `ΟΔΟΣ🫨`, `ΑΣ` directly before U+0378, ǅ and U+1C89 answer as Node does on
every supported CPython. Nothing refuses. The measure, the eleven contexts of J89-R2 over every code
point (12,255,232 strings), its 402,145 fuzzed strings, and every pair of the 307 in four contexts
(407,044), on CPython 3.11.15, 3.12.13, 3.13.18 and 3.14.10:

| CPython | J89-7 (8165f9a7): ok / refused | J89-7b: ok / refused | wrong, before and after |
|---|---|---|---|
| 3.11 | 3,956,872 / 8,298,360 · fuzz 366,129 / 36,016 · pairs 4,108 / 402,936 | all ok, 0 refused | 0 |
| 3.12 | 4,001,762 / 8,253,470 · fuzz 372,918 / 29,227 · pairs 63,316 / 343,728 | all ok, 0 refused | 0 |
| 3.13 | 4,008,032 / 8,247,200 · fuzz 372,918 / 29,227 · pairs 63,316 / 343,728 | all ok, 0 refused | 0 |
| 3.14 | 4,059,882 / 8,195,350 · fuzz 382,628 / 19,517 · pairs 201,616 / 205,428 | all ok, 0 refused | 0 |

There is no ruling, because the two runtimes agree. A string without U+03A3 is `str.lower()`. The 55
are translated first only when a precompiled class of ranges finds one. J89-R2 measured the
`translate` on every non-ASCII string as 2.01 → 12.85 µs. J89-7b measured a 63-character Thai and
Latin string without U+03A3 on 3.12 at 2.68 µs on 8165f9a7 and 0.55 µs now (`str.lower()` alone:
0.17 µs). `--suite dream` has four arms (`J89-7 dream lowercases …`), each with a block that differs
only in case: Greek with a medial-sigma twin, U+1C89 against U+1C8A, ǅ against ǆ, and (J89-7b)
`ΣΑΣ🫩` and `ΣΑΣ🩷` with a `σασ🫩` twin. Each arm compares the plan and both trees, plus a per-side
literal survivor. The first three were red on c4fc46d9 on 3.11, 3.12 and 3.13. The fourth was red
on 8165f9a7 on the same three. `--suite ts2py` compares 28 inputs against Node's `toLowerCase()`
(`runtime/toLowerCase …`). Four of them put each of the 307 on both sides of a U+03A3. The 10
inputs J89-7 and J89-R2 found refused, which now answer, are pinned against Node's answer typed into
the suite. Flipping one range's class in the table (cased to neither, ignorable to neither) reddens
those cases.

**Relative dates and the interpreter's Unicode table (F2, documented).** Node's `pyRelativeScan` and
`pyIntDigits` reproduce CPython 3.12's `\d` (UCD 15.0, 680 digits). CPython 3.11's `int()` and `\d`
read UCD 14.0 (660). So on 3.11, a count spelled in one of the 20 digits Unicode 15.0 added (Kawi
U+11F50..U+11F59, Nag Mundari U+1E4F0..U+1E4F9) is not a count to Python. `It landed 𑽓 days ago.`
stays unresolved there, where Node and CPython 3.12 to 3.14 date it 2026-09-03. Main's
hand-written dream did the same. This was not changed: the adapter is Python's own `re` and
`int()`, and pinning 3.11 to 15.0 would mean carrying a digit table for `\d`, `\b` and `\w`. In
`--suite dream`, the digit-count literal is keyed on the UCD version the reference reports: 660 on
14.0, 680 on 15.0 and 15.1, 760 on 16.0 (3.14). An unknown version is red. Each count went red on
3.11 and 3.12 when moved by one. A `ruling:` case pins the 3.11 Kawi answer, with each side's
literal; from UCD 15.0 the same case is an agreeing one.

**Re-sweep the two tables when Node or CPython moves its Unicode version (#334).** `_JS_LOWER_NODE`
(the 55 code points) and `_JS_SIGMA_NODE` (Node's Case_Ignorable / Cased class where the tables part)
in `tools/ts2py/python/ts2py/runtime.py` are DATA, true for one pairing: Node 26.13 (ICU 78.3,
Unicode 17.0) against CPython 3.11.15 (UCD 14.0), 3.12.13 (15.0), 3.13.18 (15.1) and 3.14.10 (16.0).
A Node whose ICU carries a later Unicode version changes Node's answer, and a CPython on a later UCD
changes which code points the two tables classify apart, and neither change turns anything red by
itself unless a pinned input happens to sit on a moved code point. So whenever the Node the port is
measured against, or a supported CPython, reports a new `process.versions.unicode` /
`unicodedata.unidata_version`, re-run J89-7b's sweep (every code point alone and in the eleven
sigma contexts, both walk directions, the fuzz and the pairs) and regenerate the tables from it.
Re-measured on 2026-12-11 (J100-1, this machine: Node v26.13.0, unicode 17.0, ICU 78.3; the four
CPythons above, the same versions and UCDs): the helper against Node's `toLowerCase()` over every
code point alone and in three sigma contexts (`ΑΣ<c>`, `Α<c>Σ`, `ΑΣ<c>Α`), 4,448,256 strings per
interpreter, 0 wrong and 0 raised on each; and `str.lower()` itself still maps 55 single code points
apart from Node on 3.11 to 3.13 and 28 on 3.14. CPython 3.15 (J100-X, 3.15.2, UCD 17.0, the same
Unicode version as this Node): the same 4,448,256 strings, 0 wrong and 0 raised, and `str.lower()`
maps 0 single code points apart from Node.

**A run of U+03A3 skips the walk (#334, J100-1).** Text heavy in U+03A3 lowered up to ~80x slower
than `str.lower()` (all U+03A3: 0.32 s per million characters), because each one walked out both
ways through `_js_sigma_class`. A U+03A3 followed directly by another is never final (U+03A3 is
Cased on every CPython and not in `_JS_SIGMA_NODE`), so `_js_m_toLowerCase` now writes `σ` for it
without a walk; the last of a run still walks. Answer-neutral by construction and by measure: the
old helper against the new over every code point in twelve U+03A3 contexts and 400,000 seeded
strings (an alphabet weighted to U+03A3, the table's 307 code points, case-ignorable marks and
random code points), 13,744,768 strings on each of CPython 3.11.15, 3.12.13, 3.13.18 and 3.14.10, 0
differ; the same fuzz against a helper writing `ς` there differs on 7,784,467. Timed on 3.12.13
(pure, interleaved medians of 7): all U+03A3, 1 MB, 317 -> 38 ms (`str.lower()` 3.9 ms); Greek
words, U+03A3-heavy, 1 MB, 110 -> 109 ms; random Greek, 1 MB, 22.2 -> 22.1 ms; a 63-character Thai
and Latin string, 0.570 -> 0.567 µs; a 40-character Greek sentence, 2.52 -> 2.51 µs. Node is not
touched (`toLowerCase()` is V8's).

### The component (#316 G3 U4, J89-6): generated, behind its shim

Since J89-6 `bantamkit.memory.component` runs `_generated/component.py`, compiled from
`runtime-ts/src/memory/component.ts` in the G1/G2/G3 call (it imports the compiled store, native
layer, queries sidecar, layers, dream, retrieval and usage ledger). The hand-written 1,745-line
module is retired; `memory/component.py` is the shim. G3 is generated end to end: usage,
retrieval, store, native, queries, layers, dream and component.

**The shim** keeps every name its callers use (grep over runtime-py, its tests and tools/, then the
suites): `Memory` with `layered`, `layered_for_eval`, `save` / `save_outcome` (and the old `_save`
/ `_recall` aliases), `recall` / `recall_outcome` / `recall_file`, `layer_stores`, `inject_candidates`,
`rank_all`, `usage`, `usage_census`, `queries_coverage` / `queries_missing` / `queries_write`,
`index_accounting`, `compact` / `compact_outcome`, `dream` / `dream_outcome`, `store`, `k`,
`repaired`, and the privates callers reach (`_layers`, `_show_layers`, `_binding`, `_pooled`,
`_fact_count` for `mcpserver`'s status line, `_unreadable_layers`, `_searchable_facts`,
`_walk_ascended`, `_binding_diagnosis`, `_is_profile_store`); the frozen `SaveOutcome`,
`RecallOutcome`, `CompactOutcome`, `DreamOutcome` (its `result` the dream shim's `DreamResult`);
and `normalize_name`, `_profile_store`, `_same_directory`, `_layer_label`. The boundary follows
J89-4b ruling 1: Python callers keep the dataclasses and plain values, facts cross as `Fact`s (the
store shim's `_fact_out`), a `TouchContext` as the object component.ts reads, a `StoreBinding` as
the layers module's shape, and a JS `TypeError` as the bare `TypeError`.

The layers are the stores a Python caller holds. The generated component constructs its stores
with `new MemoryStore(...)`; the shim binds that name in the generated module to the store shim's
core (`_Core`, which now also takes `(root, options)` and makes its own `MemoryStore` shim), so
every layer, the project store included, is a core with a Python face: `Memory.store` and
`_layers` hand back the same `MemoryStore` objects whose `snapshot()` pins what the generated
component reads. A native layer's face is made once, on first read; the skill layer is the
`SkillStore` adapter over the hand-written `SkillStore`. `_layers` is a list a caller may append
to or insert into (the eval harness, the dream and queries tests do): the layer is bound into the
generated component's own list. The usage ledger the component builds is the usage shim's (its
fold and rotate thresholds read at call time). `RECALL_MIN_SCORE_RATIO` and `_profile_store`,
which `tools/eval/recall/tune.py` and `test_memory_compact_tool.py` rebind on this module, are
forwarded to the generated module, as `retrieval`'s weights are. `setup()` and `batch()` stay
Python-only (ruling 1; *Where the two runtimes deliberately differ*).

**What is not compiled, and how it is reached** (`tools/ts2py/RULES.md`, *J89-6 rules*). The skill
layer, the touch modules, the asset pack, the reply-language frame and CPython's `str.lower()`
are reached through 15 adapter rows onto the hand-written modules component.ts's imports port.
Two moves made that possible without changing Node: `recallFile`'s repository half
(`process.cwd()`, `findRepo`, the touch graph over the layers, `lsFiles`, `FileSet`, the history
line, the linked names) moved statement for statement into `touch/recallfile.ts`'s `fileLinks`,
and `fire`'s three calls into `skills.ts`'s `fireOn`; the adapters make the reference's calls in
the reference's order. The census counted 82 refusals; the TS refactors that cleared the rest
(named imports for two namespaces, counted loops for `findIndex` and destructured `forEach`
parameters, `layerKind` for `split(':', 1)[0]`, `[...text]` for `Array.from(text)`, a `map` copy
of `PROJECT_STORE`, destructures for three property reads ts2py takes for method values, the
private `usage()` renamed `ledger()`) leave Node's answers unchanged: 25a9fadc's `dist` against this
tree's over a 41,166-record seeded corpus of component calls and store trees, 0 differences (three
wall-clock fields masked that differ between two runs of one dist too); `npm test` green.

**Python's answers are unchanged.** One Python-only harness answer differs from Node's and is kept
at the boundary rather than chosen: `layered_for_eval` with an engine other than `v2` raises
`ValueError("unknown engine: 'v1'")` as the reference did, where component.ts throws an `Error`
with the engine JSON-quoted (`unknown engine: "v1"`); no MCP tool, CLI or hook reaches it, and no
ruling covers it (reported to the orchestrator). `normalize_name` reaches `str.lower()` through
`pyLower`, where ts2py's `.toLowerCase()` would refuse `Σ` (a case `--suite store` pins); since
J89-7b that adapter is the runtime's `toLowerCase()` (see *Lowercase and digits*). Three
tests that reached the hand-written internals follow the generated ones:
`test_layered_reads_every_layer_and_ranks_them_as_one` spies on the profile store's core (the
method the component calls), and `queries_ref.py` hooks the generated `QueryScorer.column` and the
generated `layer_terms` beside the Python ones it already hooked (the trace and `force_off` read
what the generated walk does).

Parity beyond the suites: a seeded plan of 33,105 calls (20,000 `normalizeName`; 1,000 scenarios
over `layered`, `layeredForEval` and a budgeted store, with and without a skill, a native directory,
a profile collision and the trigger switch: save, recall, recall by name, `includeArchived`, the
outcome filter, queries listing, writing and coverage, compact, dream dry and applied, inject, rank,
accounting and the binding diagnosis) run by Node and by the generated Python and serialized by
`JSON.stringify` / its port: identical.

**Writes (J89-6 probe, both sides).** One bed under umask 022: 16 saves across the project store,
the profile store and a budgeted store (a duplicate nudge for a bent name, a validation refusal,
four budget refusals, a 0640 fact rewritten), a queries write, a stamped recall (ledger line and
read-repair), a dream applied across a diverged name collision with mtimes set, and two compactions
(three facts archived), through 25a9fadc's Python, this tree's Python and Node: the three trees
(28 entries) are identical byte for byte and mode for mode, and all 21 replies are identical. Concurrency: 4 Python and 4 Node processes saving 30 distinct facts
each through `Memory.save` into one store, each rewriting one shared name after every save (480
saves): 241 fact files, none lost, none duplicated, every one parses, no temp left, `index.md` 241
unique lines and equal to `index_text()`.

**Cost (J89-6, macOS arm64, CPython 3.12.13, Node v26.13.0; n = 9 interleaved rounds, medians;
before = `25a9fadc`, after = this tree; the project store a copy of this repository's
`.bantamkit/memory`, the profile a copy of `~/.bantamkit/memory`, 314 files, HOME scratch; each MCP
tool called through `build_server` over an in-process `mcp` client, median of three warm calls).**

| Path | Before | After | |
|---|---|---|---|
| cold `import bantamkit.memory.component` (a process) | 118.28 ms | 118.71 ms | +0.4% |
| `memory_recall` | 2.46 ms | 2.80 ms | +13.6% |
| `memory_recall`, a name-shaped query | 1.44 ms | 1.44 ms | +0.5% |
| `memory_save` | 32.02 ms | 31.93 ms | -0.3% |
| `memory_queries` (the missing list) | 1.58 ms | 2.18 ms | **+38.1%**: the body excerpt (`[...body].slice(0, 600).join('')`) spreads each body into one-character strings and joins them through the general `join` lowering (a nullish test and `_js_str` per character), in place of a slice |
| `memory_compact` | 12.51 ms | 12.59 ms | +0.6% |
| `memory_dream` (dry run) | 343.33 ms | 341.15 ms | -0.6% |
| `bantamkit_status` | 12.64 ms | 12.08 ms | -4.4% |
| `--hook` UserPromptSubmit, a process | 366.73 ms | 363.49 ms | -0.9% |
| #204 bar: 5,000-fact recall p50 of 20, a new `MemoryStore` each (bar 15 ms) | 8.03 ms | 7.99 ms | -0.5% |
| the same through a new `Memory` each | 10.96 ms | 11.99 ms | +9.3% |
| Node import / `recallOutcome` / `saveOutcome` / `queriesMissing` / `dreamOutcome` | 18.51 / 1.029 / 25.78 / 0.769 / 45.94 ms | 18.22 / 1.013 / 25.86 / 0.755 / 45.58 ms | -1.5% / -1.5% / +0.3% / -1.9% / -0.8% |

Every process-level path is within 1%; the one flag is a per-call 0.6 ms on the queries listing,
whose remedy is ts2py work (a join of a list proven to hold strings), not a shim change.

**Gates.** The F4 byte comparison (`ts2py/committed/component.py`, 60,037 bytes committed against
60,035 fresh) and the sha256 header (`test_generated_module_names_the_typescript_on_disk[component.py]`)
each red once on a scratch edit, then green. `--all` 23,299 cases, 0 failures, 241 ruled (no
ruling moved, none STALE). ts2py `cargo test` 90 passed (`j89_6_component_compiles_with_the_g3_call`,
`j89_6_component_adapters_answer_like_node` added); clippy (`-D warnings`) and fmt clean. `npm test`
2,460 passed, 0 failed, 47 skipped (`memory-skills.test.mjs` reads the ledger path through the
renamed private `ledger()`). Full pytest 5,337 passed and one failed, `test_build_identity`'s
k-floor mutation, which edited the hand-written line; it now edits the generated one, and the file
passes (12). The touched pytest files under `python:3.11` in Docker, `test_storage_bar.py` among
them: 604 passed. ruff is clean. A 20,000-query fuzz of the exact-name walk (the name-shape regex
and its strip, against a store holding three hyphenated names): 0 differences against Node (2,974
hits, 517 misses, 16,509 outside the shape).

### The lock and the hot index (#316 G4, J90-2): generated, behind their shims

Since J90-2 `bantamkit.storage.lock` and `bantamkit.storage.hotindex` run `_generated/lock.py` and
`_generated/hotindex.py`, compiled from `runtime-ts/src/storage/lock.ts` and
`runtime-ts/src/storage/hotindex.ts` in the one G1/G2/G3/G4 ts2py call. The hand-written index
(1,034 lines) and lock (77) are retired; the modules are shims. The generated store builds the
generated `HotIndex` itself (the two import each other: ts2py writes an import cycle's imports at
the end of each module, `tools/ts2py/RULES.md`, *J90-2 rules*), and `MemoryStore.index()` /
`NativeStore.index()` answer it through the shim (`HotIndex._of`, one shim per index), so a Python
caller and the store read one index.

**The Python surface is unchanged.** `exclusive(path, wait_ms=, stale_ms=, poll_ms=)` stays the
context manager its seven callers enter, over the generated `acquireLock` / `releaseLock` (lock.ts's
`exclusive` split in two, Node's answers unchanged); `LOCK_WAIT_MS` / `LOCK_STALE_MS` /
`LOCK_POLL_MS` are the generated values. `HotIndex(source, kind, home, index_dir=None)` keeps its
snake_case methods, `Path` attributes (`source`, `home`, `path`, `dir`; `real` a string), dicts
where the generated class answers Maps (`docs()`, `names()` as a keys view, `postings()`, `query()`,
`segments()`, `query_words()`, `df()`, `skipped`), `avgdl()` a float, `parse_file()`'s
`(doc, reason)` pair and `ValueError` for an unknown kind or refresh mode (the reference's
sentences; the generated class raises Node's). `size()` is the TypeScript's `docCount()` (renamed
under J89-4a's clash ruling: every Map's `.size` is a read of that name). `head_text`, `sha16`,
`shard_of`, `decode` (a `malformed postings` refusal still a `ValueError`), `encode` and the
constants are the generated ones; `dumps` stays the hand-written `json.dumps(..., sort_keys=True,
ensure_ascii=False, separators=(",", ":"))` because the UNGENERATED modules write with it
(`touch.graph`, `skillreport`, the refs; `coldindex` and `retention` until J90-3 generated them), and
`_loads` / `_iso` stayed for the hand-written cold index until J90-3 generated it (retired then). `no_gc` is Python-only (the table above). One test
reached a private: `test_touch_graph.py` reads `idx._loaded()["shards"]`, which the shim keeps as the
generated head's `shards` (no test was rewritten).

**What the generated index reads through an adapter.** `parseNative` stays the adapter onto
`divergence.parse_fact` (**J103-B1: retired; `storage/nativefact.ts` is compiled and reads with the codec, as Node does**) (the #228 row above: the reference's index keeps reading a native file with
PyYAML); since the generated index reads a native file's `links` and `tags` from `parseNative`'s
`meta`, the adapter now carries it, as the reference's `_secondary` read it. The realpath an index
is named by stays `os.path.realpath` (`nodeRealpath`, below); `extractRefs` / `factRefs` are
`touch.refs`; the serialisation is `dumpJsValue` (`json.dumps` of the value as `fromJs` reads it).

**Found by J90-2, settled by J90-3 to Node's answer (the orchestrator's ruling): a source through a
dangling symlink.** The rest of this paragraph is J90-2's account as it stood; since J90-3 the
`nodeRealpath` adapter is Node's function (`realpath(3)`, the parent resolved and the name joined
as spelled where it throws), so both runtimes name the index by the link, and the case is agreeing
(the subsection below). The reference names an
index by `sha16(os.path.realpath(source))`, and `os.path.realpath` follows a dangling symlink to its
missing target; Node's `realpathSync` refuses it and the port keeps the link as spelled. So the two
runtimes name such a source's index (and its head's `source`) differently, and each rebuilds the
other's. It predates generation (9c6bc181 answers the same on both sides) and generation keeps it:
the generated Python reaches `os.path.realpath` through the `nodeRealpath` adapter. Pinned in
`--suite storage-index` as `ruling: UNRULED DIVERGENCE (J90-2) the hot index of a source through a
dangling symlink — realpath and sha16` with a literal per side; a live symlink is compared and pinned.
Left to the orchestrator.

**Python answers that moved to Node's (inputs no user path is known to reach).** Generation makes
the Python side answer what the TypeScript answers where the hand-written module differed from it
on an input no suite held: an `exclusive` path holding a NUL (main raised CPython's `ValueError`;
now Node's: the open fails, the wait runs out and the block runs unlocked); a source whose realpath
holds a POSIX surrogateescape byte (main raised `UnicodeEncodeError` out of `sha16`; now hashed as
Node's UTF-8 writes it); a frontmatter whose `tags:` / `links:` line follows a `\r`, U+2028 or
U+2029 (JS's `^` under `m`; main's `re.MULTILINE` saw only `\n`); a `KeyError` out of the native
`metadata:` read (main raised; now `{}` as for any other refusal); `HotIndex.path` built with
`path.join` (a `..` in `home` is collapsed); an index file's JSON integer of 16 or more digits or
`-0` read as `JSON.parse` reads it (main read the exact Python int, J90-1F having moved only floats).

**Settled before generation (J90-1F, 9c6bc181), recorded here by J90-RF (F5).** J90-1 pinned sixteen
storage inputs `UNRULED`; J90-1F settled fifteen to one answer (the sixteenth is the #228 row in the
divergence table). The ones a 0.40.0 Python user can see, each pinned in `--suite storage-index` or
`storage-lock` with a literal per side: a hand-edited head whose `lens_total` holds `1.0` (0.40.0
rebuilt the index; now read as `1` and trusted: Node's), a head whose `full_at` is spelled with a
lowercase `t` and `z` (0.40.0 trusted it; now unreadable, so a full refresh rewrites it: Node's), a
postings shard whose run length is `1.0` (0.40.0 raised `malformed postings` on every query of the
shard; now `1`: Node's), a postings shard, a head line or a cold segment holding an invalid UTF-8
byte (refused and rebuilt on both: Python's answer, Node moved), and the lock file's mode (0.40.0
created it `0o755`; now `0o666` before the umask, `0o644` under 022: Node's). `CHANGELOG.md`
entries 18 and 21.

**Write and lock safety (J90-2 probe; this tree's Python and Node against 9c6bc181's).** On a 2 MB
HFS+ volume (`hdiutil`) and under `ulimit -f 64`, over a copy of this repository's `.bantamkit/memory`
(92 facts; the facts on a normal disk, the index on the volume): a rebuild into 48 KB of free space
(ENOSPC mid-shards), the same with space back, a build then one new fact patched onto a FULL volume,
the same with space back, the lock taken on a full volume, and a rebuild under `ulimit -f 64`
(EFBIG, a short write) then without it. All eight steps answer identically on the four sides,
byte for byte on every index file (`full_at` masked): the refusals leave `persisted` false, no
`.tmp` file and no head, the patch onto a full volume answers `patched` from memory with the old
head on disk, and the next reader with space rebuilds or patches to the same bytes; the lock on a
full volume is not held after its 200 ms wait, and no lock file is left. Lock: a free lock, a stale
one (20 s old) taken over at once, a fresh one waited out (200 ms), a wall clock stepped +5 s and -1 s
mid-wait (still ~200 ms: the wait is on a monotonic clock), stepped +100 s (the lock then looks stale
and is taken), and a directory that refuses the lock file (given up at once): identical on all four
sides. Concurrency: 3 Python, 3 Node and one 9c6bc181 Python process, 400 locked read-increment-
rename rounds each through `exclusive` on one counter, four runs: 2,800 every time, no body run
unlocked, no lock or temp file left.

**Real data (J90-1's `run_idx.mjs` over copies of the user's stores, 14 sources: 12 native
directories, this repository's and the home store; 674 docs).** This tree's Python against
9c6bc181's Python: 14 of 14 sources identical (docs, skipped, loose, the head's bytes but `full_at`,
every shard's bytes); this tree's Node against 9c6bc181's Node: 14 of 14. Python against Node: 11 of
14 on both trees alike — the three others differ only in a `skipped` sentence for two native files
PyYAML and the codec refuse in their own words (a `mapping values are not allowed here` against the
port's named refusal): a difference 9c6bc181 answers the same way, not one J90-2 moved.

**Cost (J90-2, macOS arm64, CPython 3.12.13, Node v26.13.0; n = 9 interleaved rounds, medians,
one fresh process per side per round; before = 9c6bc181, after = this tree; the real-data copy above,
14 sources, 674 docs; the first save into a copy of this repository's store whose index exists; the
#204 bar store of 5,000 synthetic facts).**

| Path | Python before | Python after | | Node before | Node after | |
|---|---|---|---|---|---|---|
| cold import (`hotindex` + `store`) | 95.11 ms | 95.69 ms | +0.6% | 7.81 ms | 8.00 ms | +2.4% |
| cold build, 14 sources | 409.12 ms | 620.27 ms | **+51.6%** | 266.95 ms | 264.69 ms | -0.8% |
| a new index per source: fast refresh, `segments`, `cols` | 4.73 ms | 11.60 ms | **+145.0%** | 4.83 ms | 5.08 ms | +5.2% |
| held indexes: fast refresh + `query`, x20 | 5.10 ms | 25.66 ms | **+403.0%** | 4.06 ms | 3.95 ms | -2.7% |
| a full refresh of every source (nothing moved) | 14.89 ms | 36.68 ms | **+146.4%** | 31.17 ms | 31.17 ms | +0.0% |
| the first `memory_save` (`MemoryStore.save`, index patched) | 33.12 ms | 55.12 ms | **+66.4%** | 29.01 ms | 27.54 ms | -5.1% |
| #204 bar: 5,000-fact recall p50 of 20, a new `MemoryStore` each (bar 15 ms) | 8.39 ms | 13.84 ms | **+64.9%** | 2.89 ms | 2.70 ms | -6.7% |

Every Python path that touches the index is slower: the generated index runs each read through the
runtime's general helpers (`_js_get`, `_js_lt`, a callback per element) where the hand-written one
used C-speed set and `min`/`max` checks over a column and `json.loads` with native integers, and the
generated stat and hash calls go through adapter objects (`BigIntStats`, `Hash`). Before J90-2's runtime
fast paths (JSON integers, `new Map(entries)`, `Object.keys`/`entries`, the two `every` tests) the bar
was **20.89 ms, over its 15 ms**; with them it is 13.28-13.84 ms, under the bar with 1.2-1.7 ms to spare.
Carried to #317 (ts2py performance), not fixed here: a typed column check that reads a proven-int
list at C speed, a stat adapter that does not build an object per call, `shardOf` without the `Hash`
adapter, and the decode loop's per-element dispatch. Node moves within ±7% on every path (the
TypeScript changed only in spelling); the one move past 5%, +5.2% on the new-index path, is
0.25 ms on 5 ms, and the paths beside it moved the other way.

**Gates.** The F4 byte comparison (`ts2py/committed/hotindex.py`, `ts2py/committed/lock.py`) red on a
scratch hand edit of each committed module, then green (507 cases); the sha256 header
(`test_generated_module_names_the_typescript_on_disk[hotindex.py]` / `[lock.py]`) red on a one-byte
change to each TypeScript source, then green. The `ruling: UNRULED DIVERGENCE (J90-2)` pin goes
STALE (and its python literal red) when the realpath adapter keeps a dangling link as Node does.
`--all` 23,462 cases, 0 failures, 243 ruled (no ruling moved; the #228 hot-index ruling holds).
ts2py `cargo test` 94 passed (`tests/g4.rs` added: four tests, each red under its mutation: a
`delete` that always answers true, an `every` fast path that takes a bool, a JSON fast path that
never falls back, an iteration that visits deleted entries, `2**53` lifted as an int, the cycle
undetected); clippy (`-D warnings`) and fmt clean. `npm test` 2,460 passed, 0 failed. Full pytest
5,344 passed, 0 failed (before the runtime fast paths `test_storage_bar.py` failed at 20.91 ms).
The touched pytest files under CPython 3.11.15: 537 passed; `storage-lock`, `storage-index`,
`storage-log`, `storage-cold`, `storage-tiers`, `storage-retention` and `store` green with a 3.11
reference (`--python`). ruff is clean.

### The cold index, retention and the tiers (#316 G4, J90-3): generated, behind their shims

Since J90-3 `bantamkit.storage.coldindex`, `bantamkit.storage.retention` and
`bantamkit.storage.tiers` run `_generated/coldindex.py`, `_generated/retention.py` and
`_generated/tiers.py`, compiled from the TypeScript in the one G1/G2/G3/G4 ts2py call, and
`storage/index.ts` (the re-export table) is compiled too, as `_generated/index.py` (held by the F4
compare; `bantamkit/storage/__init__.py` stays the hand-written package file over the shims). The
hand-written cold index (322 lines), retention (859) and tiers (249) are retired; no "#316 G4 not
generated" adapter row remains (the `ColdIndex` / `ColdIndexError` rows are retired:
`tools/ts2py/RULES.md`, *J90-3 rules*). `storage/retention-child.ts`, Node's child entry script (a
top-level `await`), is not generated: its Python counterpart is `python -m bantamkit.storage.retention`.

**The Python surface is unchanged.** `ColdIndex(name, home, cold_dir=None)` keeps its snake_case
methods, `Path` attributes, dicts where the generated class answers Maps, `query()`'s tuples, `add`
taking a dict (the TypeScript's `addDocs`: an exported compiled class's `add` would make every
`Set.add` of the call a run-time dispatch, J89-4a's rule) and `ValueError` for a bad name; the store
shim's `cold()` answers the generated index through it (`ColdIndex._of`). Retention keeps every
public name (`run_retention`, `parse_now` with its `ValueError`, `due`, `maybe_spawn(home, cwd, *,
server=False)`, `child_main(argv, now=None)`, `search_archived(checkpoint, search, home=None)`,
`sync_jobs` / `shiftwork_cold` answering the shim, `hook_log_reducer`, `bundle_bytes`, `job_doc`,
the constants); the tiers every function, `settings_paths` as `Path`s and a `Memory` handed over as
the generated one it wraps. The retired `hotindex._loads` / `_iso` went with the hand-written cold
index.

**Three seams stay CPython.** The archive's fsynced write (`retentionFs`, moved to
`storage/retentionfs.ts`; the reference's `_write_archive`), the detached spawn (`storage/
retentionspawn.ts`; `subprocess.Popen` of `python -m bantamkit.storage.retention`), and the child's
async half: `childMain` awaited the experience miner after a dynamic `import()`, so retention.ts
keeps the compiled sweep half (`childSweep`: claim the day, run, record) and `storage/
retentionmain.ts` (Node only) runs the skill audit and the miner after it; the shim's `child_main`
does the same two halves, the second synchronous. No `async`, `await` or `import()` is lowered.

**Tests that reached a retired private.** Three Python tests swapped `retention._write_archive`;
they swap `retention.retention_fs.writeArchive`, as Node's tests swap `retentionFs.writeArchive`
(the same strength: the one write retention makes). The cold index's `builtins.open` spy is
unchanged: the `coldFs` adapter reads through the builtin `open`, so it still counts every shard a
query opens. Node's tests and the conformance suites import `retentionFs` and `childMain` from their
new modules.

**Settled: a source through a dangling symlink (J90-2's divergence, the orchestrator's ruling:
Node's answer).** The `nodeRealpath` adapter is Node's function, `realpath(3)` and the parent where
it throws, so both runtimes name the hot index of such a source by the link; a path below the link
and a directory name spelled in another case on a case-insensitive filesystem (where `realpath(3)`
answers the filesystem's spelling and `os.path.realpath` kept the caller's) agree too. The
`ruling: UNRULED DIVERGENCE (J90-2)` case is an agreeing case with a literal per side, six cases red
on 743b54b9's adapter. No other `realpath` caller is in the J90-3 modules (retention names a root's
job index by `storeId`, the `pyRealpath` adapter, agreeing since J89-1F).

**Settled (J90-3F, the orchestrator: one shared sentence): a cold file that is not JSON.** J90-3
found a `ColdIndexError` for a manifest that is not JSON quoting each runtime's own parser:
`Expecting property name enclosed in double quotes: line 1 column 2 (char 1)` (CPython's `json`) on
the reference, `Expected property name or '}' in JSON at position 1 (line 1 column 2)` (V8) on the
port, pinned `ruling: UNRULED DIVERGENCE (J90-3)`. It predated generation (743b54b9 answered the
same). Both runtimes now answer ONE sentence with no parser's wording in it, for the manifest, a
segment and a shard alike: `cold index manifest unreadable: the file is not JSON` (`cold index segment
<id> …`, `cold index shard <NN> …`); `coldindex.ts`'s `readJson` throws its own `COLD_NOT_JSON` when
`JSON.parse` refuses, so the `coldErrorText` adapter only ever words a failed read (CPython's
`OSError` and decoder wording, on both sides, as before). The pin is an agreeing case in
`--suite storage-cold` with a literal per side (red on 2cca2564 on both sides). No other error
sentence in the G1–G4 generated modules quotes a JSON parser's message: `layers.ts` quotes PyYAML's
(ruled), `store.ts` / `native.ts` / `component.ts` quote the codec's own `BantamError`s, and the two
`parseJson` readers (`queries.ts`, `tiers.ts`) answer no sentence at all; a compiled read of a
`JSON.parse` SyntaxError's `message` still raises (`_JsJsonParseError`), so a new one cannot slip in.

**Fixed (J90-3F): the temps a killed writer left.** Every G4 writer writes `<file>.<pid>.tmp` and
renames it over `<file>`: the cold index's segments, shards and manifest, the hot index's head and
shards, retention's archives and `retention.json`. A SIGKILL (or a power cut) between the write and
the rename left the temp, and since the next write's pid differs, nothing ever removed it (J90-3
measured eight of nine killed children leaving `<archive>.<pid>.tmp`, on all three sides). Now each
writer removes ITS OWN stale temps, by one rule on both runtimes (`lock.ts`'s `removeStaleTemps`,
generated): a regular file named `<base>.<digits>.tmp` whose `base` the writer writes and whose
mtime is older than the lock's stale window (`LOCK_STALE_MS`, 10 s) — the window after which the
lock already treats its holder as dead. A pid-liveness test was not chosen: CPython's `os.kill(pid,
0)` on Windows sends CTRL_C rather than testing the pid, and a pid says nothing across pid
namespaces or hosts sharing a home. A live writer never holds a temp that old: each temp is written
in one call and renamed at once (the archive is now compressed BEFORE its temp is opened, on both
sides, so the temp is never idle while gzip runs), and every write moves its mtime. The cold index
sweeps under its lock on every `addDocs` / `compact` (so on every retention run, which compacts
every cold index); the hot index on every persist, under its lock, only names of its own index
(`<sha16>.json`, `<sha16>.*.json`), never another index's in the same directory; retention at the
start of each run (`retention.json`'s temps) and of each root's archive pass (`*.json.gz`'s),
reporting each removed path in `deleted`. `writeState` also removes its own temp when the write
fails, as every other G4 writer already did. A directory, a symlink, a fresh temp, a name with no
pid and a name the writer does not write are left. Pinned in `--suite storage-cold`,
`storage-index` and `storage-retention`, and by a test per writer on each side (red on 2cca2564).

**Settled (J90-3F): the audit half of the child.** The shim's `child_main` ran the skill audit and
the miner inside `except OSError`, so anything else they raised (an `ImportError` of the miner, a
`TypeError`) left the child with a traceback, where Node's `retentionmain.ts` swallows every throw
in its `catch`. Both are silent, and neither costs the sweep (which runs and is recorded before the
audit): the shim now catches `Exception`, Node's answer. Node's audit is reached through
`childAudit.daily` so its test can swap it, as the Python test patches `bantamkit.skillreport.daily`.
`--suite storage-retention`, `J90-3F an audit that throws a TypeError` (red on 2cca2564's Python).

**Accepted as is (the orchestrator, J90-3F), and why each side's answer is the one kept.**
- *The short archive write* (below): NODE's answer moved, to the reference's: Python's `fh.write`
  already wrote all or raised, so Python's answer did not move. Kept because a truncated archive
  renamed into place refused that job forever (`archive exists and differs`).
- *The opt-out switch read through JS `trim`*: Python's answer moved (743b54b9's `str.strip()` also
  stripped U+001C..U+001F and U+0085 and kept U+FEFF). Kept because the switch is one string read
  by both runtimes from the same environment: one reading, and the generated one is JS's.
- *A failed sweep's `error` record naming `Error`*: Python's answer moved (743b54b9 wrote the Python
  class, e.g. `ValueError`). Kept because `retention.json` is shared on disk, and the record is
  written by the compiled `childSweep`, whose `e.constructor.name` is the JS class on both sides.

**Python answers that moved to Node's.** Where the hand-written module differed from the TypeScript
on an input no suite held, generation makes Python answer Node's, each now pinned: the
`BANTAMKIT_RETENTION` / `BANTAMKIT_SKILL_AUDIT` switch read through JS `trim` (743b54b9's `strip()`
also stripped U+001C..U+001F and U+0085 and kept U+FEFF: `off\u001c` was off on the reference and
on on the port; `--suite storage-retention`, `J90-3 the BANTAMKIT_RETENTION switch is read through JS
trim`); a sweep's `error` record naming the JS class (`Error`) where the reference named Python's;
a `child_main` claim or sweep that raises anything (the reference let all but an `OSError` out); and
a cold-index JSON integer read as `JSON.parse` reads it (`-0`, 16 digits or more).

**Moved to Node's answer, found by J90-R (F4): a job doc whose `file` is absolute.** Compaction keeps
a doc of a root's job cold index while `<root>/<file>` is a file. `keepUnder` joins the two with
`path.join`, so an absolute `file` names a path UNDER the root; the hand-written Python (743b54b9,
0.40.0) joined with `Path /`, where the absolute path wins, and kept a doc naming any existing
absolute file. Over `a` (absolute, outside the root), `b` (`real.json`), `c` (gone), `d`
(`../root/real.json`), `f` (absolute, inside the root) and a later `e`, 0.40.0's Python kept
`a b d e f`; this tree's Python and Node keep `b d e`. bantamkit writes a root-relative `file` for
every job it archives (`.shiftwork/archive/<job>.json.gz`), so only a hand-built doc is absolute.
Node's answer is kept: the join is one rule on both runtimes, and the cold index is shared on disk.
`--suite storage-retention`, `J90-RF compaction drops a job doc whose file is absolute` with a
literal per side (both red when `keepUnder` resolves the path instead of joining it);
`CHANGELOG.md` entry 22.

**Fixed in Node (J90-3): a short archive write.** `retentionFs.writeArchive` wrote the archive with
ONE `writeSync` and did not read its count, so under a file-size limit (`ulimit -f`: write(2) answers
a short count, then EFBIG) a truncated archive was renamed into place; it failed to verify (nothing
was deleted) but stayed, and every later run refused the job as `archive exists and differs`. The
reference's `fh.write` writes all or raises (`archive write failed`, nothing left). The write now
loops as `logsegment.ts`'s `writeAll` does. `test_a_short_archive_write_renames_nothing_into_place_
and_is_refused` and its Node twin (red on 743b54b9's Node: `archive did not verify`).

**Measured (J90-3; this tree's Python and Node against 743b54b9's Python, macOS arm64).**
- *Real data* (copies of this machine's `~/.bantamkit` hooks, usage, touch logs and memory, this
  repository's `.bantamkit/memory` and `.shiftwork`; a fixed clock `2026-11-16T12:00:00.000Z`): two
  retention runs (the second a no-op), the status lines before and after, five archived-job
  searches, the job cold index, and a facts cold index per memory store built 100 docs a segment,
  queried, compacted, compacted with a `keep`. Over the whole tree (46 jobs, 40 archived, 394
  ledgers deleted, 2,529 logs folded, 90 rotated) Python equals Node in every answer and in all
  21,858 files (each `.gz` compared decompressed, a cold manifest's `created` masked); the status
  lines differ only in the bytes a rotated `.gz` holds (the ruled `gzipSync` row). Against
  743b54b9's Python the same over the tree without jobs 63..99 (21,675 files, 23 archived): equal,
  status lines included. 743b54b9 cannot run the rest: its tokenizer is quadratic on a long text
  that is not ASCII (job 63, 640 KB: over 120 s, killed), which this unit fixed in the runtime
  (`_js_code_units`, `tools/ts2py/RULES.md`, *J90-3 rules*; 0.93 s).
- *Write safety* (an 8 MB HFS+ volume and `ulimit -f`; 17 steps, three sides): a cold `add` into
  20 KB of free space (ENOSPC), a compaction on a full volume, an `add` under `ulimit -f 16`
  (EFBIG), each then with space back; retention archiving onto a full volume (the job that does not
  fit refused `archive write failed`, the others archived), the hook log folded and rotated on a
  full volume (left as it was, then folded and rotated), and retention under `ulimit -f 16`. Every
  answer and every file (a `.gz` decompressed) is the same on the three sides once the Node short
  write above is fixed; no `.tmp` is left and nothing is lost. A cold index whose sync failed
  mid-write keeps a segment and some shards with no manifest: rows no reader trusts, as designed.
- *A SIGKILLed child* (eight real jobs; the child killed after 1, 3 and 5 archives, nine kills on
  three sides): nothing lost (every original either still there or in an archive that verifies),
  and the next day's run completes, the tree then equal to an uninterrupted run's but for
  `retention.json` and, when the kill landed during an archive's write, that write's orphan
  `<archive>.<pid>.tmp` (eight of nine), never removed by a later run, on all three sides: found,
  not fixed by J90-3; fixed by J90-3F (above: a later run removes it once stale).
- *Speed* (n = 9 interleaved fresh processes, medians, this tree against 743b54b9): cold build
  (two 300-doc segments) 153.9 ms against 114.6 (+34%), 20 cold queries 165.9 against 35.7 (+364%),
  a compaction with `keep` 114.2 against 64.7 (+76%), a retention run over eight real jobs 1,408
  against 1,287 (+9%), the tier lines x5 1,792 against 1,767 (+1%), the first `memory_save` 55.7
  against 55.9 (0%); the #204 bar (limit 15 ms) 13.40 against 13.37 ms p50 over 15 rounds (the
  ranges overlap; the only changed code on that path, `_js_code_units`'s identity test, runs 59
  times a recall, about 3 us). The cold index is read only for `include_archived` and retention
  runs detached: carried with J90-2's index paths to #317.

### The last speed gap and what the hand-written Python got wrong (#316 G4, J90-P4)

**The 207 bytes.** J90-P3's real-data run had Python's `logs: usage/*` total 207 bytes under Node's
after retention (4,963,736 against 4,963,943). It is the ruled `gzipSync` row above, not a new
difference: of the 108 segments retention rotated, 94 differ in compressed size (CPython's level 9,
XFL 2, against Node's level 6, XFL 0), every one equal decompressed, and the 94 differences sum to
exactly 207. Python's and Node's status lines read over the SAME bytes (a copy of Node's bed for
each) are equal, the usage total included.

**A difference found and fixed: the held head's inode.** `hotindex.ts` keys its held head on
`${mtimeNs}:${size}:${ino}`; the adapter `Stats` carried no `ino`, so the generated Python read
`undefined` there and kept a head renamed over by one of the same mtime and size, where Node and
the hand-written 9c6bc181 reloaded it. Fixed in the adapter (`tools/ts2py/RULES.md`, *J90-P4
rules*), red on efda7291 in `test_storage_hotindex.py` and its Node twin.

**Speed** (n = 9 interleaved fresh processes, medians in ms; 9c6bc181 hand-written, efda7291, this
tree; the same machine and inputs as J90-P3):

| path | Python 9c6bc181 | Python efda7291 | Python J90-P4 | Node efda7291 | Node J90-P4 |
|---|---|---|---|---|---|
| hot index build (14 sources) | 402.6 | 500.8 | 495.8 | 262.9 | 260.8 |
| held query x20 | 6.6 | 10.3 | 9.2 | 4.1 | 2.8 |
| full refresh | 15.7 | 30.4 | 26.4 | 38.0 | 34.8 |
| cold build | 84.7 | 102.8 | 93.5 | 37.1 | 31.4 |
| cold query x20 | 35.9 | 57.3 | 57.6 | 21.0 | 20.7 |
| compaction with `keep` | 51.3 | 67.3 | 63.4 | 30.5 | 28.6 |
| first `memory_save` | 31.8 | 42.7 | 41.2 | 27.6 | 27.2 |
| retention run | 1,236 | 1,222 | 1,222 | 207 | 203 |
| tier lines x5 | 1,419 | 741 | 744 | 243 | 244 |
| #204 bar p50 | 8.07 | 8.53 | 8.39 | 2.66 | 2.66 |

Seven Python paths are still slower than the hand-written module. The floor is the same on each:
the time is in per-value JS-semantics helpers (`_js_get`, `_js_m_get`, `_js_strict_eq`, `_js_add`,
`_js_rows`) applied to values read from JSON, which prove nothing, so neither a typed method body
nor a Map fact reaches them (lowering a fresh Map's `get` / `set` inline in the cold query's row
loop measured 3%). What the hand-written Python did there instead is skip the semantics:

- it summed and compared JSON integers as Python ints: a cold query whose term frequencies pass
  2^53 answered `18014398509481986` where Node (and the generated module) answer
  `18014398509481984` (two rows of `9007199254740993`; measured on 9c6bc181, this tree's generated module
  and Node);
- its row check (`_is_rows`: `isinstance(r[3], int) and not isinstance(r[3], bool)`) admits every
  int past the doubles, which JS's `Number.isInteger` admits too but then rounds;
- it read the cold rows as trusted shapes (`for name, seg, _field, tf in table.get(t, ())`,
  `owners.get(name) == seg`, a `Counter`), where the TypeScript reads a short row's missing items
  as `undefined` and compares with `===`.

Each is an answer the generated module gives as Node does and the hand-written one did not; the
speed it bought is the gap above.

### Per-call shape guards, and the floor they leave (#316 G4, J90-P5)

**Adapter members audited.** `--suite ts2py` lists, with the TypeScript checker, every member the
compiled sources read off an object an adapter builds and asks the adapter what it provides: a
member read and not provided is red, so the `Stats.ino` class of difference cannot hide again
(`tools/ts2py/RULES.md`, *J90-P5 rules*; red with `ino` removed, and with `meta` dropped from
`parseNative`'s dict). None is missing today.

**What moved.** Three per-call guards in the adapters, each a C-speed check of a value's shape that
hands the value over as it is and otherwise takes the unchanged path: `_lifted` (`dumpJsValue`)
for lists, plain dicts and plain Maps of strings, safe ints and nested lists / dicts of them;
`hash_hex` / `Hash.update` for any string without a surrogate; `_os_text` likewise. No TypeScript
changed, so Node's answers and timings are unchanged.

| path (n = 9 interleaved, median ms [min..max]) | Python 9c6bc181 | Python e59e9661 | Python J90-P5 | Node e59e9661 | Node J90-P5 |
|---|---|---|---|---|---|
| hot index build (14 sources) | 406.9 [402.5..440.4] | 496.1 [493.8..499.7] | 483.0 [478.7..486.5] | 261.2 | 264.3 |
| held query x20 | 6.1 [5.5..7.8] | 8.5 [8.3..9.9] | 8.5 [8.2..8.9] | 3.1 | 3.0 |
| full refresh | 16.6 [16.1..18.5] | 27.2 [26.2..27.7] | 26.1 [25.1..28.0] | 35.1 | 36.0 |
| cold build | 85.4 [84.0..88.1] | 94.3 [93.9..125.2] | 89.7 [88.8..93.3] | 32.1 | 30.9 |
| cold query x20 | 36.0 [35.7..36.5] | 57.7 [57.3..57.9] | 57.6 [57.2..59.8] | 20.9 | 21.2 |
| compaction with `keep` | 51.1 [50.6..52.6] | 63.1 [62.4..65.0] | 58.6 [58.3..59.6] | 28.1 | 28.7 |
| first `memory_save` | 32.2 [31.7..33.4] | 41.8 [41.3..43.3] | 40.1 [39.4..43.3] | 27.2 | 27.1 |

**The floor, measured, path by path.** All seven are still slower than the hand-written module.

- *Cold query* (+60%, 1.1 ms a query): the row loop is 727 us generated against 173 us
  hand-written over the same 3,324 rows; the hand-written loop checks nothing (`for name, seg,
  _field, tf in rows`, `owners.get(name) == seg`, a `Counter`), and the body alone with no check
  is 167 us. Any sound fast copy must check each row (a list of four, two strings, a number a
  double holds) because a short row, a `true`, a `-0` or an int past 2^53 answers differently in
  JS (J90-P4's list): that check alone is 45-65 ns a row, and with every helper inlined the loop
  is still 314-374 us. A per-row guard that proves only the row's own items moved nothing (761
  us): the time is in the Map reads and `+` on a Map value, which no row guard proves, and a
  fallback row that stores an unproven sum rules out a Map value fact (RULES.md, *J90-P5 rules*).
  The shard read adds about 140 us over `json.loads` (ints exact past 2^53, NaN refused) and the
  owners map 65 us (`_js_get` of each segment's id).
- *Hot index build* (+19%): `derive` 125 ms against 75 ms. Tokenizing is the same 37 ms on both
  sides; the rest is the per-token count (`c[fi] = c[fi]! + 1` on a Map value, four helpers a
  token where the hand-written module calls `Counter(toks)` once a field) and the per-term
  postings: inlining every helper of that closure by hand moved the build 483 -> 472 ms. Parsing
  natives reads each file three times (`parseNative`'s own read for `meta`, then `safeRead`)
  where the hand-written module read it twice: 27 ms of `pyReadText`.
- *Full refresh* (+57%): the head write is 14 ms against 6 ms (the lazy tail parsed by the exact
  JSON reader on first need, 3.7 ms, which the hand-written module paid at open; the head's
  `_lifted`, now 2.0 ms, where `df` holds index-like keys that `_js_own_keys` must order).
- *Held query* (+39%): per-shard `lookup` / `decodeSegments` helpers on segments read from JSON,
  unchanged by this unit.
- *Cold build, compaction, first save* (+5%, +15%, +25%): what remains after the dump guard is
  the same row and Map helpers as the cold query, and `_js_rows` over rows the body could mutate
  (a list snapshot would not see an append JS sees, so the generator stays).

What the hand-written code skipped on these paths is J90-P4's list: JSON ints past 2^53 summed and
compared exactly where JS rounds, rows trusted without a shape check, a short row read by
unpacking where JS reads `undefined`.

### Guarded inline expansion, interpreter versions, and a mypyc spike (#316 G4, J90-P6)

**What moved (`tools/ts2py/RULES.md`, *J90-P6 rules*).** Inside a loop body, `m.get(k)`, `a === b`
/ `a !== b` and `a + b` are written inline: the helper's own first branch under an exact-type
guard, the unchanged helper call otherwise; an operand that is not a name or a literal is bound
once by `:=` in the guard's first test. No TypeScript changed, so Node's answers and timings are
unchanged. Seven helpers were measured; four (`_js_get`, `_js_num`, `_js_coalesce_value`,
`_js_list_at`) and comprehension elements moved no path past the three-helper form's spread and
put the wheel 12.4 KB over 794b63a6 (cap +4.8 KB); the three cost +3.1 KB.

| path (n = 9 interleaved, median ms [min..max], CPython 3.12.13) | 9c6bc181 (hand) | 794b63a6 | J90-P6 | J90-P6 + mypyc runtime | J90-P6 + mypyc runtime, coldindex, hotindex | Node |
|---|---|---|---|---|---|---|
| hot index build | 410.4 [404.8..416.6] | 484.8 [480.5..500.2] | 481.4 [476.8..510.9] | 447.3 | 431.2 [429.4..440.8] | 261.6 |
| held query x20 | 5.6 [5.4..5.6] | 8.9 [8.4..9.2] | 8.8 [8.3..9.7] | 6.9 | 6.4 [5.5..7.6] | 3.1 |
| full refresh | 17.4 [16.2..17.9] | 26.2 [25.5..27.6] | 26.3 [25.5..28.5] | 24.2 | 24.5 [23.5..64.2] | 36.0 |
| cold build | 85.6 [83.8..87.0] | 89.5 [89.1..91.6] | 86.8 [86.5..90.6] | 65.3 | 62.1 [60.2..63.3] | 30.8 |
| cold query x20 | 36.3 [35.6..38.9] | 57.7 [57.2..58.9] | 53.6 [53.1..55.5] | 50.5 | 31.2 [30.9..32.2] | 20.8 |
| compaction with `keep` | 51.3 [50.4..52.9] | 59.1 [57.4..60.8] | 57.1 [56.1..58.8] | 46.7 | 42.6 [41.9..44.1] | 28.4 |
| first `memory_save` | 32.1 [31.3..34.4] | 39.8 [38.9..41.3] | 39.1 [38.3..39.7] | 33.2 | 33.1 [31.6..35.5] | 27.2 |

The expansion's own share (cProfile, 794b63a6 -> J90-P6): the cold query's `_js_m_get` calls
118,120 -> 18,300, `_js_strict_eq` 66,520 -> 40, `_js_add` 33,240 -> 0, total tottime 177.0 -> 153.3
ms; the hot build's `_js_m_get` 145,995 -> 54,047, `_js_add` 70,470 -> 19,100. Every path is still
slower than the hand-written module in pure Python. Size: wheel 962,958 -> 965,687 bytes (cap
967,773); `_generated/*.py` 740,763 -> 759,495 bytes raw, 145,351 -> 147,999 gzip -9. The committed
form (literal operands left alone, `type(t := x)`) re-measured against the form in the table, n =
9 on 3.12: every path within the other's spread (cold query 55.1 against 55.6, hot build 491.0
against 493.6).

**The gap is the same on every supported interpreter** (same table, other CPythons; median ms,
hand / 794b63a6 / J90-P6): cold query 3.11 33.8 / 57.7 / 53.2, 3.13 32.9 / 59.4 / 55.0, 3.14 33.2
/ 53.9 / 50.8; hot build 3.11 414.9 / 497.0 / 495.8, 3.13 435.6 / 523.6 / 518.7, 3.14 417.0 /
489.2 / 487.1; held query 3.11 5.4 / 8.6 / 9.2, 3.13 5.6 / 9.8 / 9.5, 3.14 5.7 / 8.9 / 9.1. 3.13 is
the slowest of the four on every Python column; no version closes the gap (PEP 659's specializing
interpreter speeds the helper calls and the hand-written code alike).

**Whole-loop guard (measured, not built).** One C-speed guard over all rows of the cold query's
loop and an unchecked body (`micro_loop.py`, 3.12): 394 us against 751 generated as 794b63a6
lowered it, about 510 with the per-op expansion, and 178 hand-written; the guard alone is 228 us,
more than the body. On 3.14 the Python-level guard (487) beats the C-level one (508).

**mypyc (measured, nothing shipped).** mypy 2.4.1, CPython 3.12.13, macOS arm64
(`cp312-darwin` only; no other platform tag was built). The runtime compiles after: the classes
interpreted code subclasses or that multiply inherit `Exception` (`_JsObject`, the `Error`
hierarchy, `_JsMatchArray`) moved to an uncompiled sibling (compiled `isinstance()` did not see an
interpreted subclass of a non-native class); every other class `allow_interpreted_subclasses`;
surrogate literals as `chr()`; `-> bool` / `-> str` on `__bool__` and a property; `var-annotated`
and `override` silenced. `coldindex` and `hotindex` compile too with `-> object` on each property
and `ClassVar` on each `_js_*` class attribute. Compiling all 22 generated modules did not run:
a compiled class under the interpreted `Error` hierarchy segfaulted assigning `self.message`, and
with those classes non-native a hand-written `MemoryValidationError` refused its arguments.
`.so` bytes (raw / zip -9): runtime only -g1 1,755,648 / 472,034, -g0 1,342,608 / 399,501, -g0 +
`strip -x` 1,068,080 / 355,429; runtime + coldindex + hotindex 3,302,568 / 807,485, 2,598,056 /
682,958, 1,964,872 / 603,403; all modules 13,654,104 / 3,028,770, 10,900,120 / 2,551,492, 8,357,064 /
2,240,987 — against a 962,958-byte pure wheel. The pure-Python fallback needs no code: a platform
wheel would carry the `.so` beside each `.py`, and CPython's path finder tries extension modules
before source (verified: `bantamkit._generated.store.__file__` is the `.so`). What shipping it would
need from ts2py: `-> object` on each property it emits, `ClassVar` on each `_js_*` class attribute
(a native class turns a class attribute into a per-instance slot, which `_js_class_names` read as a
descriptor), the class split above, and `mypy_extensions` at run time for the `mypyc_attr`
decorators (or a guarded import). No value annotations: every gain above is untyped code compiled
to C calls; typed parameters were not tried.

### The generated Python compiled with mypyc, as it stands (#316 G4, J90-P7)

**What moved (`tools/ts2py/RULES.md`, *J90-P7 rules*).** The runtime and all 22 generated modules
compile with mypyc (mypy 2.4.1) straight from the committed files, with no step between: classes
are non-native with `_ClassVar` lists and `-> object` getters; a method holding a closure forwards
to a module function (mypyc/mypyc#1205); `instanceof` is `_js_instanceof` (`-> bool`); a module
variable is `_JsAny`; four shim-rebound names read at call time (`lib.rs`, `REBOUND`); the runtime's
constants are `_Final`; `fromJs` moved from the adapters into the runtime. The adapter module stays
interpreted. No TypeScript changed. Interpreted, every change is the same code or an alias of it:
`pytest`, every conformance suite and `--all` are green on the pure build AND with the `.so` files
beside the `.py` files (cp312, and cp311 for the `--python` 3.11 suites).

**Three mypyc faults that change answers silently**, each pinned by `tests/j90p7.rs` (compiled leg
with `TS2PY_MYPYC` set), none in a mypyc release or issue we could find for the last two:
a compiled `isinstance(x, C)` of a non-native class C tests the exact type (`flatten_classes`
takes it for a native class), so an interpreted subclass is not an instance and `_js_get` read
`undefined` from every adapter object; a class whose base mypy sees as `Any` (the adapters'
`BantamError`, built by `__getattr__`) is built on `object` alone; and an unannotated function
returning a generic `isinstance` answers the int `1` / `0` (the `instanceof` probe printed
`1,1,0` where Node prints `true,true,false`; the compiled `--all` run before that fix was green,
so no conformance case reaches an `instanceof` value). A module variable typed by its first value
refused a forwarded `GATE_FLOOR = 1.5` (TypeError, pytest red before `_JsAny`).

| path (n = 9 interleaved, median ms [min..max], macOS arm64) | 9c6bc181 (hand) 3.12 | J90-P7 pure 3.12 | J90-P7 mypyc 3.11 | 3.12 | 3.13 | 3.14 | hand 3.11 / 3.13 / 3.14 | Node |
|---|---|---|---|---|---|---|---|---|
| hot index build | 415.6 [406.4..435.8] | 494.1 | 420.1 | 430.9 [412.7..449.5] | 449.3 | 439.0 | 428.4 / 442.9 / 421.9 | 269.7 |
| open + query | 6.67 [5.7..7.1] | 6.62 | 5.91 | 6.75 | 6.21 | 6.26 | 6.22 / 6.22 / 6.10 | 5.16 |
| held query x20 | 5.59 [5.5..5.8] | 9.24 | 4.98 | 5.48 | 5.92 | 6.44 | 5.45 / 5.71 / 5.87 | 2.71 |
| full refresh | 16.68 [16.1..17.6] | 27.63 | 23.11 | 23.24 [22.0..24.4] | 24.39 | 24.68 | 15.91 / 17.89 / 16.75 | 37.56 |
| cold build | 85.83 | 89.67 | 45.55 | 47.99 | 53.01 | 56.54 | 92.14 / 107.43 / 87.65 | 32.52 |
| cold query x20 | 36.69 [36.1..38.9] | 55.57 | 40.93 | 30.69 | 32.67 | 35.12 | 34.21 / 33.50 / 33.65 | 21.66 |
| compaction with `keep` | 51.96 | 58.99 | 35.91 | 37.00 | 39.43 | 41.69 | 53.75 / 62.21 / 53.78 | 29.70 |
| retention run | 1251.9 | 1236.5 | 904.8 | 955.0 | 981.4 | 962.9 | 1296.8 / 1415.1 / 1228.2 | 218.5 |
| tier lines x5 | 1445.0 | 781.6 | 678.5 | 698.9 | 734.1 | 761.3 | 1367.9 / 1630.0 / 1742.7 | 252.7 |
| first `memory_save` | 33.06 | 40.21 | 29.97 | 30.87 | 33.27 | 33.46 | 34.30 / 36.03 / 33.45 | 28.08 |
| #204 bar recall p50 | 8.23 [8.1..9.4] | 8.96 | 7.70 | 8.52 | 9.17 | 9.33 | 8.05 / 8.94 / 8.68 [8.3..9.0] | 3.06 |

Against the hand-written module on the same interpreter, the compiled build is faster or inside its
spread on every path except: **full refresh** on all four (+36 to +47%), **cold query** on 3.11
(+20%) and 3.14 (+4%, outside a 32.8..34.6 spread), and the **#204 bar** on 3.14 (+8%). The pure
build is J90-P6's code: every path within J90-P6's spread on that interpreter but held query 3.12
(9.24 against 8.85, max 9.2) and compaction 3.11 (62.5 against 61.5), both within 4%. Runtime +
coldindex + hotindex alone (3.12): hot build 437.5, held 5.70, full refresh 23.70, cold query 30.68,
bar 8.56 — no better than all modules on any path that still loses.

**Full refresh is not a compiler gap** (cProfile of one refresh of 14 sources, 3.12; compiled code
appears as its caller's tottime): the compiled build spends 3 ms in 26 `os.listdir` where the
hand-written one makes 14 `os.scandir` calls (the generated `refresh` lists a native directory and,
in `remove_stale_temps`, the index directory once per write; the hand-written one did neither
twice), 750 `os.stat` against 736, and the interpreted adapters 722 `stat_sync` / `Stats` objects
and 694 `path_basename`. The JSON encode and decode are the same 6 ms on both. Closing it means
changing what the TypeScript asks the file system (both runtimes) or compiling the adapters.

**Not taken, measured.** Compiling the adapter module: after a concrete `BantamError`, a native
`_JsReadMap` and `cmp_codepoint`'s function attribute replaced by a list, it compiled and
segfaulted on the first hot-index build (exit 139). Native generated classes: `_js_object_get` reads
an instance's `__dict__` and `Object.freeze` overrides `__setattr__`, neither of which a native
class has. Type annotations from TypeScript types (lever 1) were not built in this unit.

**Size.** Pure wheel 968,167 bytes (J90-P6's rebuilt here 966,014; cap x1.005 = 970,844). `.so`
total, all modules, `-g0` + `strip -x`, raw / zip -9: cp311 8,414,344 / 2,209,453; cp312 8,425,944 /
2,165,111; cp313 8,307,352 / 2,154,858; cp314 8,274,152 / 2,133,459; cp312 at `-g1` unstripped
13,421,544 / 2,910,790. Runtime + coldindex + hotindex, cp312, `-g0` + strip: 2,037,736 / 593,638.
`mypy_extensions` is not needed at run time (the runtime falls back to an identity decorator).
Compile time, all modules: about 35 s per interpreter on this machine.

**The compiled gate is one command (J90-RF2).** `tools/release/compiled-gate.sh --python <py>`
makes a scratch worktree of HEAD (or `--rev`) with its own venv and Node build, builds the
compiled wheel there (`BANTAMKIT_MYPYC=1`, or takes `--wheel`), unpacks its extensions beside the
worktree's `.py` files (mypyc's group library `<hash>__mypyc.<suffix>` beside `bantamkit/`, where
the wheel puts it), and refuses to go on unless every module of the compile set imports from an
extension and `build_identity` says `mypyc (36 compiled, 1 interpreted)` (23 when the gate was written, before G5; 25 at G5). It then runs pytest and
`--all` in the worktree with a load logger in its venv (a `.pth` file) that records, at the exit of every
Python process, where each `bantamkit._generated` module was loaded from, and fails if any
process loaded one from a `.py` in the tree under test or none loaded a compiled one. HOME is a
scratch directory throughout; the worktree is removed at the end (`--keep` keeps it). Its checks
are `tools/release/compiled_gate.py`, pinned by `runtime-py/tests/test_compiled_gate.py`.

Why: the compiled runs J90-PF and J90-PF2 reported green were `PYTHONPATH=<compiled tree> node
run.mjs --all`, and every reference script puts `<checkout>/runtime-py/src` first on `sys.path`,
so they loaded the `.py` files. Run for real (J90-RR, 3.12, the `.so` files in-tree) the compiled
build was red: six errors in `test_build_identity`, 12 `cli` failures in `--all` and a dead
`version` server per fixture, because those copy `bantamkit/` into a scratch tree and left the group library behind (each copy
now takes it, `tools/conformance/lib/pypackage.mjs`, so a copy is the same build as the checkout);
four `test_conformance_harness_resilience` failures, a different cause (the rig named
`<repo>/.venv/bin/python`, which that tree lacked; it now uses the running interpreter); and
`version` then left `run.mjs` with an unsettled promise, so Node exited 13 with no FAIL line and
the suites after it never ran (a suite that does not settle is now one red suite, and a run that
dies inside a suite prints a FAIL line naming it). A real install is not affected: the group
library is in the wheel's `RECORD` (`docs/install.md`, *Compiled wheels*).

### The compiled build's last three losses closed (#316 G4, J90-P7B)

J90-P7's compiled build lost full refresh (all four interpreters), cold query (3.11, 3.14) and the
#204 bar (3.14). Each was profiled first (cProfile for the interpreted parts, macOS `sample` for
the compiled ones); what each turned out to be, and what closed it:

- **Full refresh was the head's second line dumped again.** A full refresh that finds nothing moved
  still rewrites the head (`full_at`), and `write` dumped `files`, `docs`, `df` and `lens` again:
  4.6 ms of JSON plus 1.5 ms of UTF-16 slicing of a non-ASCII text, of a 17.9 ms refresh of 14
  sources. `hotindex.ts` now keeps the second line it wrote (`IndexData.tailText`, cleared by any
  patch that changes a doc) and, per process, the line it last wrote at each head path
  (`WROTE_TAIL`): a head read back whose second line is exactly that text holds what `tailLine`
  gives for what it parses to, so the write reuses it. A second line in any other spelling is dumped
  again (case `J90-P7B a write reuses the second line only when this process wrote that text`). Also:
  `patch` builds its maps in one loop and `order` only past its early return, and a native file is
  listed by name (`mdNames`), so `statListing` takes no `path.basename` of a path it just joined.
  The stale-temp sweep (`removeStaleTemps`) still lists the index directory on every write (2.3 ms
  of the refresh): sweeping once per process breaks `J90-3F a hot index persist removes its own
  stale temps` (a second index in the same process must still sweep), and a directory-mtime test is
  blind to a temp made between a write and its stat and to a 1 s mtime clock, so it was not taken.
- **Cold query was each query parsing the same shards again.** `ColdIndex.shard` now keeps, per
  shard, the text it last parsed and the table it gave, and reuses the table when the text read
  (still through `coldFs`, so the read count a test spies on is unchanged) is the same; no stat is
  trusted (case `J90-P7B a cold shard rewritten to the same length is read as written`). Node and
  Python both: cold query x20 3.12 36.2 (hand) / 12.4 (compiled) / 20.6 (pure); Node 21.9 -> 10.2.
- **The bar was CPython's `round(x, 9)`**, 10,000 per recall at 5,000 facts (every doc scores
  above 0 for that query), each through a decimal string (`float.__round__` -> `PyOS_snprintf`):
  15% of a compiled recall, called from compiled code into the interpreted adapters. It is now the
  runtime's `_js_py_round_float9` with `pyRoundFloat9`'s own J68-5 fast path (`tools/ts2py/
  RULES.md`, *J90-P7B rules*). The rest of the 3.14 gap is the generic `Any` arithmetic mypyc writes
  for the counted loops of `bm25Segments` (`binary_op1`, `PyNumber_Index`, `float_add` in the
  samples): with `retrieval` left interpreted on 3.14 the bar was 7.98 against 8.27 compiled
  (n = 7), and typed locals in the proven loop copies would need annotated functions (mypy skips
  the body of an unannotated one, so an annotation inside it compiles to nothing) — not built.
  Also exact and pinned: POSIX `path.basename` / `dirname` from the last `/`, `pyReadText` through
  `io.open` for a path `PurePath` leaves as it is, `statSync`'s option check without a set.

| path (n = 9 interleaved, median ms; hand [min..max]) | 3.11 hand / pure / mypyc | 3.12 | 3.13 | 3.14 | 3.12 J90-P7 pure / mypyc | Node J90-P7 / now |
|---|---|---|---|---|---|---|
| import | 129.28 [118.2..139.8] / 93.09 / 102.51 | 148.42 [141.3..183.8] / 103.73 / 119.28 | 150.86 [141.7..155.6] / 106.53 / 122.12 | 138.63 [136.4..158.1] / 106.32 / 121.97 | 105.10 / 116.38 | 30.19 / 20.59 |
| hot index build | 423.51 [417.0..479.4] / 491.38 / 411.39 | 413.33 [405.1..465.1] / 483.10 / 412.60 | 440.43 [434.1..452.0] / 518.37 / 432.74 | 420.02 [410.4..436.8] / 489.79 / 435.07 | 484.76 / 419.95 | 278.82 / 269.17 |
| open + query | 7.16 [5.6..7.9] / 6.90 / 6.22 | 6.85 [5.7..8.4] / 6.43 / 7.24 | 6.36 [5.6..7.4] / 6.38 / 5.97 | 6.50 [5.3..8.4] / 6.50 / 5.81 | 7.10 / 6.62 | 5.42 / 6.41 |
| held query x20 | 5.50 [5.4..6.0] / 9.39 / 4.99 | 5.54 [5.5..5.8] / 8.88 / 5.42 | 5.64 [5.6..6.0] / 9.67 / 5.92 | 5.75 [5.6..6.4] / 9.13 / 6.20 | 8.75 / 5.45 | 2.79 / 3.04 |
| full refresh | 16.12 [15.3..17.3] / 19.17 / 15.82 | 16.48 [16.1..18.3] / 19.00 / 16.35 | 17.71 [17.0..31.3] / 20.91 / 15.81 | 16.84 [16.3..20.1] / 19.27 / 16.45 | 26.17 / 23.21 | 35.70 / 17.34 |
| cold build | 91.01 [89.4..96.6] / 93.97 / 44.27 | 85.02 [84.0..87.8] / 88.10 / 47.47 | 104.86 [103.4..106.8] / 110.13 / 51.36 | 84.87 [84.0..87.9] / 86.79 / 55.98 | 87.23 / 47.61 | 32.46 / 34.47 |
| cold query x20 | 34.15 [33.7..35.7] / 21.01 / 11.31 | 36.18 [35.9..37.1] / 20.59 / 12.41 | 33.15 [32.6..35.8] / 24.40 / 13.11 | 33.44 [32.8..34.3] / 21.18 / 13.89 | 54.15 / 30.44 | 21.85 / 10.23 |
| compaction with `keep` | 53.65 [52.4..60.5] / 59.09 / 33.62 | 51.77 [51.0..54.3] / 56.33 / 35.28 | 61.67 [60.5..64.1] / 69.38 / 36.47 | 51.65 [50.8..56.6] / 55.93 / 40.44 | 57.44 / 36.26 | 29.63 / 29.09 |
| retention run | 1287.41 [1280.9..1344.0] / 1271.43 / 911.64 | 1241.82 [1235.4..1278.6] / 1217.55 / 956.30 | 1408.93 [1395.2..1426.8] / 1415.66 / 969.73 | 1222.03 [1216.8..1237.4] / 1189.16 / 955.30 | 1218.13 / 939.08 | 231.33 / 226.88 |
| tier lines x5 | 1356.76 [1343.8..1411.6] / 719.03 / 662.89 | 1428.86 [1421.0..1460.0] / 769.45 / 691.57 | 1615.90 [1604.7..1634.7] / 792.95 / 721.60 | 1735.00 [1719.1..1794.8] / 801.77 / 747.84 | 769.69 / 680.42 | 256.63 / 251.82 |
| first `memory_save` | 33.54 [32.8..37.6] / 40.73 / 28.11 | 32.45 [31.8..33.7] / 37.99 / 30.05 | 35.35 [35.0..36.5] / 46.21 / 30.99 | 32.86 [32.3..70.9] / 40.12 / 31.30 | 40.08 / 30.45 | 28.63 / 28.59 |
| #204 bar recall p50 | 8.22 [7.6..8.6] / 7.81 / 6.84 | 8.20 [8.1..8.8] / 8.09 / 7.55 | 8.68 [8.5..8.8] / 8.94 / 8.34 | 8.49 [8.2..9.7] / 8.12 / 8.62 | 8.73 / 8.63 | 2.96 / 2.83 |

Compiled, every path is at or below the hand-written module's median, or inside its spread (hot
build 3.14 435.1 in 410.4..436.8, held query 3.13 / 3.14 5.92 / 6.20, the bar 3.14 8.62 in
8.2..9.7). Pure (3.12) against J90-P7's pure: every median lower or inside its spread (held query
8.88 in 8.4..9.6, cold build 88.10 in 86.1..91.5). Node against J90-P7's Node: full refresh 35.7 ->
17.3, cold query 21.9 -> 10.2; open query 6.41 and held query 3.04 inside J90-P7's spreads (5.0..9.6,
2.6..3.1).

**Real data, byte for byte.** The user's stores copied to scratch (the repo's `.bantamkit/memory`
and `.shiftwork`, `~/.bantamkit`, the 120 `~/.claude/projects/*/memory` directories: 31,779 files,
245 MB), each side on its own fresh copy: retention twice and the tier lines around it, archive
search, the jobs and facts cold indexes (add, query, compact, compact with `keep`), the facts hot
indexes (query, postings), a hot index per native directory (fast and full refresh), the memory
component's recall over seven queries on both stores, its dream dry run and compaction, then the
dream applied across the two stores and compaction forced under a 9,000-byte budget (63 and 45
facts archived). Python pure, Python mypyc 3.12, Python mypyc 3.14 and J90-P6 answer every one
identically, and leave the same 28,452 files byte for byte (the usage ledgers' `ts` masked, a
ledger named by its store's path matched by content). Node answers the same but in the two places
already pinned: the ruled gzip row of the status line (207 bytes, *J90-P4*) and the YAML refusal
sentence of five native facts (`YAML_REASONS_PY` / `YAML_REASONS_NODE`, `storage-index`); the same
files are skipped on both sides.

### The platform wheels and the compiler package (#316 G4, J90-P8; #337, J90-PKG)

**The compiled build ships (J90-P8).** `runtime-py/hatch_build.py` compiles J90-P7's set, the
runtime and the 22 generated modules (`_ts2py_adapters.py` stays interpreted), with mypyc 2.4.1
when `BANTAMKIT_MYPYC=1` is set, and tags the wheel for its interpreter and platform; unset, the
build is the pure `py3-none-any` wheel, byte for byte what it was before the hook, and any other
value is refused. `tools/release/build-wheels.sh` builds the set from the sdist: macOS arm64 on
this Mac with python-build-standalone interpreters (`uv`), manylinux x86_64 and aarch64 in
cibuildwheel's `manylinux_2_28` images under local Docker; `tools/release/smoke-wheel.sh`
installs one wheel and drives it; `tools/release/publish.sh` builds, checks and uploads the
whole set. `build_identity`'s `compiled` field tells the two Python builds apart (the
divergence row above). Steps and the platform matrix: `docs/install.md`, *Compiled wheels and
the pure fallback*. No answer moved: the suites run against both builds.

**The compiler is its own package (J90-PKG).** `tools/ts2py` holds no bantamkit name. The
runtime's source is `tools/ts2py/python/ts2py/runtime.py`; bantamkit's half is
`tools/ts2py-bantamkit/`: `ts2py.toml` (the host file, every adapter row with its reason,
passed with `--config`), `adapters.py` (the source of `_ts2py_adapters.py`), `census.mjs` and the
cargo tests that compile bantamkit's modules. The rules stay in `tools/ts2py/RULES.md`. J90-D
repointed the comments that still named `tools/ts2py/src/adapters.rs` and changed the
`shipped_note` line to name the moved sources; regenerating rewrote that one comment line in
`_ts2py_runtime.py` and the header of `_ts2py_adapters.py`, and no other byte.

**What a Python user sees change** across #314, #315 and #316 G1-G4, entry by entry with
before, after and Node's answer: [the 1.0.0 Python migration note](python-1.0.0-migration.md).

### CPython 3.13 and 3.14 answer 3.12's answers (#316 G4, J90-P8F)

J90-P8 installed every wheel it built and ran the suites under each interpreter, which put 3.13
and 3.14 through the conformance suites for the first time (CI and every earlier gate ran 3.11 and
3.12). They failed, on the PURE wheel as on the compiled one, so the cause was the interpreter and
not mypyc: the Node port reproduces CPython 3.12, and 3.13 and 3.14 changed some of the answers
3.12 gave. `requires-python = ">=3.11"` promises both, and the wheels ship for both, so each
change is pinned: Python now gives 3.12's answer, which is Node's, on every interpreter. Nothing
changed on 3.12, and no ruling was added: every difference below could be pinned. On 3.11 one
answer moved, toward Node: CPython 3.11.15's `invalid choice` sentence, which its gate had never
run (J90-P8 ran eleven suites against 3.11, not `cli` or `memorycli`).

**Where the pins live.** `runtime-py/src/bantamkit/stdlib312.py` is the one hand-written module
that asks the standard library a question whose answer moved, each function either 3.12's own
code or the live answer corrected by a rule exact for the one change it undoes (its docstring
names each). The adapters (`tools/ts2py-bantamkit/adapters.py`) and the hand-written modules ask
it instead of the library: `Path.exists()`/`is_file()`/`is_dir()`/`resolve()` and `json.loads`
were rewritten to `stdlib312.path_exists(...)` and so on at every call site under
`runtime-py/src/bantamkit` (126 sites, by an AST rewrite; `os.DirEntry`, `zipfile.Path` and
other non-`pathlib` objects still answer with their own method). The CLIs parse with
`bantamkit/_argparse312.py`, CPython 3.12.13's `argparse.py` vendored verbatim
(`stdlib312.argparse`), on every interpreter: on 3.12.13 it is the interpreter's own file byte
for byte, and 3.11.15 needs it too. A label-driven decode
resolves through `bantamkit/_codecs312.py`, 3.12.13's alias table and module list, the registry
`runtime-ts/src/charsets.ts` already holds. `runtime-py/tests/test_stdlib312.py` pins the 3.12
literals on every interpreter and, below 3.13, that each pin IS the live library; removing a pin
turns it red on 3.13 or 3.14 (measured by swapping each pin back to the library: json, resolve
and the suffix red on both, the datetime sentences and the predicates red on 3.14).

| what moved | CPython change | failing before (suite / node) | who differed | pinned in |
|---|---|---|---|---|
| a trailing comma: `Illegal trailing comma before end of object` at the comma, not 3.12's `Expecting property name enclosed in double quotes` (or `Expecting value`) at the next non-blank | 3.13, gh-113149 (`Lib/json/decoder.py`, `Modules/_json.c`) | shiftwork 3 (`unparseable-checkpoint`, `unparseable-non-ascii-offset`); validate 29 (`raw_decode/...`); cargo `j89_5a` under `TS2PY_PYTHON` 3.13 | hand-written `shiftwork._read_valid` and `contract.extract_json`; the `parse_json` adapter; the validate reference | `stdlib312.json_loads` / `json_raw_decode` / `pin_json_error` |
| a `\uXXXX` escape whose four digits end the document: `Unterminated string starting at` the opening quote, not 3.12's `Invalid \uXXXX escape` at the `u` (3.12's C `scanstring` tested `next + 4 >= len`) | 3.13.x and 3.14.x (`Modules/_json.c`; 3.13.18 and 3.14.10 both answer it) | validate 1 on 3.14 (`raw_decode/... "\u00e9`) | `contract.extract_json`; the validate reference | `stdlib312.pin_json_error` (`_ends_in_u_escape`) |
| `\B` matches an EMPTY string; 3.12's `SRE_AT_NON_BOUNDARY` answered no whenever the whole string was empty | 3.14, gh-124130 | validate 3 (`pattern/dialect/178 "\B"`, `2427 "\A\B"`, `2725 "$\B"`) | the JSON Schema `pattern` search (`contract._BoundedRe`, its child); the validate reference | `stdlib312.re_search` / `without_nonboundary` (each `\B` outside a class made a never-match, for an empty string only, after the pattern is compiled as given) |
| `re.error` is `re.PatternError` (`error` kept as an alias), so the pattern child named it `PatternError`, which `builtins` lacks | 3.13 | none measured (the parent re-raised it as `RuntimeError`) | `contract._PatternChild` | the child reports `error` for any `re.error` |
| `list.sort`'s `count_run` takes non-strictly descending runs, so the first incomparable pair, and the TypeError's two type names, moved | 3.13, gh-116554 ("Relax list.sort()'s notion of 'descending' runs") | store 1 (`the recall tie-break over 50000 generated lists`) | the REFERENCE: both runtimes sort recall with the compiled `sort_scored` | the case is armed below 3.13 only, withheld above with a note (the J63-1b shape), plus a literal case on the arming |
| `Path.resolve()` no longer raises `RuntimeError("Symlink loop from %r")` for a loop in non-strict mode | 3.13 (pathlib docs, "Changed in version 3.13: symlink loops are treated like other errors") | store 1 (`str(OSError) and the symlink-loop RuntimeError`), recall-strings 1 (`Path.resolve(): ... and the loop`) | the `py_resolve` adapter, `shiftwork._real_target`, the references | `stdlib312.path_resolve` (3.12's `check_eloop` over `os.path.realpath`) |
| `PureWindowsPath.is_absolute()` became `ntpath.isabs()`, which stopped calling `/x` absolute | 3.13, gh-44626 | store 1 (`ntpath.splitroot and PureWindowsPath parsing`) | the `py_is_absolute` adapter on Windows; the reference | `stdlib312.win_is_absolute`, `nt_isabs` |
| the `IOBase` finalizer reports a failed `close()` through `sys.unraisablehook` | 3.13, gh-62948 | wire 2 (`j66-3: #181 stdout closed mid-answer`): `Exception ignored in: <_io.BufferedWriter name=7>` / `BrokenPipeError` on stderr | `mcpstdio.serve_stdio` | fd 1 is claimed by `serve_stdio` itself (the SDK's own `_claim_fd`, no new private name); on a broken pipe the buffer's descriptor is pointed at the null device and flushed (`_quiet_dead_pipe`) |
| `argparse` wraps a usage line inside a mutually exclusive group, and spells `invalid choice: ... (choose from 'a', 'b')` with reprs | 3.13 (`Lib/argparse.py`: `_check_value` joins `repr(str(choice))` where 3.12.13 joins `str`, and `_format_usage` wraps group parts; 413 diff lines from 3.12.13 to 3.13.18, 995 to 3.14.10, which also colours help) | cli 4, memorycli 8 (`help-columns-*`, `usage-block*`, `bad-choice`, `install-bad-host`); and on CPython 3.11.15, whose `_check_value` also joins reprs, cli 1 + memorycli 2 (`install-bad-host`, `bad-choice`, `list-bad-filter`) | `mcpserver`, `memory.__main__`, `criticreplay`, `evalrun` | `stdlib312.argparse`: 3.12.13's module, vendored, on every interpreter |
| `encodings.aliases` grew (`cp00858`, `windows_31j`, `ibm01140`; 3.14 `iso_8859_8_i`, `cseuckr`, `ms874`, ...) and `palmos` 0x9B became U+203A | 3.13 and 3.14 (`Lib/encodings/aliases.py`; `palmos.py`, gh-135995 "Missing char in palmos encoding") | charsets 3 (`charsets.ts is what the generator writes`, `CODEC_ALIASES`, `single-byte palmos`) | `docread._decoded_body`; the reference | `stdlib312.codec_decode` over `_codecs312`; the charsets reference answers the pinned registry from 3.13 and the generator byte-compare is withheld there with a note |
| `punycode` decodes bytes past the last `-` without ASCII-checking them, so `errors="replace"` swallows what 3.12 raised on | 3.13 (`Lib/encodings/punycode.py`) | docread 3 (`charset-raises-punycode.eml`), pytest 1 | `docread._decoded_body` | 3.12's ASCII check, asked first |
| `html.parser` unescapes attribute values through `_unescape_attrvalue` -> `_replace_attr_charref` -> `unescape`, so `unescape` left `parse_starttag`'s own names | 3.13.x/3.14.x security releases (HTML5 attribute and CDATA handling) | docread 2 (`xmp-charref-4301.html`), pytest 2 (`HTML_UNESCAPE_BOUNDED` False, the whole-markup fallback in use) | `docread._with_bounded_unescape` | every module function that reaches `unescape` is rebuilt over the capped namespace (`_bounded_namespace`); on 3.12 that set is empty |
| `date`/`datetime`/`timezone` range sentences: `month must be in 1..12, not 13`, `day 30 must be in range 1..28 for month 2 in year 2026`, `year must be in 1..9999, not 0`, no full stop after the offset repr | 3.14, gh-109798 | store 6 (`frontmatter scalar: date ... / datetime ...`), recall-strings 1 (`load_grants over the config family`) | `factcodec`'s PyYAML read (and `divergence.parse_fact`, `skillfile`), the grants-config adapter | `stdlib312.pin_datetime_error` (`factcodec.safe_load`) |
| `Path.exists()`/`is_file()`/`is_dir()` answer `False` for every `OSError`; 3.12 re-raised all but ENOENT/ENOTDIR/EBADF/ELOOP, so an EACCES parent RAISED (and `save`'s check before a write must) | 3.14 (`Lib/pathlib`: the predicates call `os.path.exists`/`isdir`/`isfile`) | store 1 (`facts is readable but not traversable`), install 2 (`an origin that could not be STATTED`: the reference), pytest 2 (`restore` names the unreadable directory) | the `py_exists`/`py_is_dir`/`py_is_file` adapters and every hand-written call | `stdlib312.path_exists` / `path_is_dir` / `path_is_file` (3.12's `_ignore_error`) |
| `PurePath.suffix` of `a.` is `.` | 3.14, GH-82805 | store 1 (`PurePath / and with_suffix`) | the `py_suffix` adapter; the reference's `with_suffix` | `stdlib312.path_suffix`; the store reference carries 3.12's `with_suffix` from 3.13 (no product path asks it) |
| `io.DEFAULT_BUFFER_SIZE` 8 KiB -> 128 KiB | 3.14 | pytest 1 (`the two render failure rigs straddle the measured stdout buffer`) | the TEST's rig: 40 cells no longer passed the crossover | the large rig scales with the buffer, `max(40, io.DEFAULT_BUFFER_SIZE // 256)` (40 below 3.14, 512 on it) |

**The references.** Where a conformance reference asks the library itself (`store_ref.py`,
`layers_ref.py`, `charsets_ref.py`, `validate_ref.py`, `install_ref.py`), it asks the live library below 3.13, exactly as before, and
the pin from 3.13, so the expected answer is 3.12's on every interpreter; `test_stdlib312.py` is
what makes those one reference. Two cases cannot be asked of a 3.13 interpreter at all (3.12's C
listsort; the generator's live registry), and those are withheld there with a note naming them,
the shape J63-1b uses for the winpaths case below 3.12, never a `ruling:`.

**Installed-layout pytest nodes.** Eleven nodes failed from an installed wheel on every
interpreter, 3.11 and 3.12 included, because each asks about the checkout's layout (the asset pack
at `<repo>/assets`, force-included only when a wheel is built). `conftest.checkout_only` skips them
when the imported package has a `bantamkit-*.dist-info` beside it, with `CHECKOUT-ONLY` in the
reason, and runs them unchanged in a checkout; `test_packaging.py::
test_checkout_only_skips_do_not_fire_in_a_checkout` requires the condition false in one.

**Gates (J90-P8F, macOS arm64; 3.11.15 python-build-standalone, 3.12.13 the repo venv, 3.13.18 and
3.14.10 Homebrew).** `node tools/conformance/run.mjs --all`: 3.12 23,659 cases, 0 failures; 3.13
23,657, 0; 3.14 23,657, 0 (240 ruled-different there against 242: CPython 3.14's Unicode 16.0
makes U+1C89 a letter, as Node's 17.0 does, so `skillaudit` compares those two cases instead of
ruling them); 3.11 23,658, 0. The compiled build (the cp313/cp314 wheels the J90-P8 hook builds
from the sdist, installed, `runtime-py/src/bantamkit` a copy of the install): 3.13 23,650, 0 and
3.14 23,650, 0, `build_identity` `mypyc (23 compiled, 1 interpreted)` (seven store cases fewer:
the scratch tree has no `.bantamkit/memory` corpus). Full pytest: 3.11 5,395 passed, 3.12 5,396,
3.13 5,392, 3.14 5,391, none failed; from an installed compiled wheel with `src/bantamkit` linked
to it, 3.13 5,381 and 3.14 5,380 passed with the 11 `CHECKOUT-ONLY` skips. ts2py `cargo test`
54/54 and the host crate 72/72, both again with `TS2PY_PYTHON` a 3.13 venv, the host crate 72/72
under a bare 3.14 too (a bare 3.13 has no PyYAML, which `j89_5b` needs); clippy and fmt clean.
`npm test` 2,467 passed, 0 failed, 47 skipped. ruff clean.


### The pure build against the hand-written Python, after J90-R (#316 G4, J90-RF)

**The owner's bar is "never slower than the hand-written Python", and the pure wheel (Windows,
musl, any platform without a compiled wheel) does not meet it yet.** J90-R measured the pure build
slower than 9c6bc181 on four paths; J90-RF profiled each and changed the one place a TypeScript
spelling was the cost, `HotIndex.derive` and `encodeSegments`: the per-doc `forEach` callback is a
counted loop, the shard memo is read inline (no closure per term, so `Map.get` takes ts2py's guarded
dict read), each term's posting row is built as it is counted and pushed as it is (no count triple
copied into a new row, 68,000 fewer `_js_get` calls on the build below), and `encodeSegments` holds
the open run in locals instead of reading the last five numbers back. Same index bytes
(`--suite storage-index` compares every file byte for byte), Node within its spread (the 14-source
build 213-222 ms before and 220-222 after, best of 7, three alternating runs).

**Measured (`bench/drive.py`, n = 7 interleaved fresh processes per side, medians [min..max] ms,
macOS arm64; hand = 9c6bc181, pure = this tree, comp = this tree's mypyc wheel built locally).**

| Path | 3.12 hand | 3.12 pure | 3.12 comp | 3.14 hand | 3.14 pure | 3.14 comp |
|---|---|---|---|---|---|---|
| hot cold build, 14 sources | 401.9 [397..431] | **457.8** [455..459] | 401.6 [395..412] | 389.8 [387..401] | **446.3** [443..457] | 394.7 [393..399] |
| hot open + query | 5.68 | **6.18** | 5.66 | 6.61 | 5.91 | 5.39 |
| hot held query x20 | 5.61 [5.4..6.7] | **8.39** [8.2..9.0] | 5.50 | 6.02 | **8.05** | 5.49 |
| hot full refresh | 16.64 [16.0..29.6] | **18.18** [17.8..18.9] | 16.22 | 15.53 [15.2..22.8] | **17.58** | 15.94 [15.1..16.4] |
| cold build | 84.49 | **85.83** | 46.48 | 79.74 | **81.34** | 52.05 |
| cold compact with keep | 50.81 | **55.77** | 33.96 | 48.37 | **53.29** | 36.43 |
| first `memory_save` | 31.99 | **35.73** | 29.02 | 31.14 | **35.14** | 29.54 |
| cold query x20, retention run, tier lines x5, #204 bar | 35.9 / 1234 / 1405 / 8.09 | 20.4 / 1211 / 742 / 7.82 | 12.4 / 933 / 696 / 7.53 | 30.5 / 1177 / 1497 / 7.72 | 20.2 / 1159 / 740 / 7.42 | 12.7 / 933 / 695 / 7.67 |

J90-R's pure figures on the same bench were 475.5 (build), 8.42 (held), 18.24 (full refresh) and 37.9
(first save); the build moved -3.7%, the others within their spread. The compiled build is at or
under the hand-written one on every path but the import (within its spread) and the 3.14 full
refresh (15.94 against 15.53, inside both ranges).

**Why the rest is not closed here, from the profiles.** Each gap is the general helpers' cost per
operation, not an algorithm: the hand-written code and the generated code do the same work.
- *Build* (phase timers, best of 6, 3.12: hand 363 ms = parse 217 + derive 72 + write 62; pure 424 =
  parse 244 + derive 95 + write 72): `parse` pays for each fact through the adapters
  (`parse_native`, `extract_refs`, `py_read_text`, `py_text`) about 40 us more a file over 680
  files; `derive` still writes each count through `_js_put` and reads it through `_js_get` (31,000
  calls), sets through `_js_m_set` (69,000) and pushes through `_js_m_push`.
- *Held query* (per index and call: hand refresh 5.4 us + query 13.0; pure 9.2 + 18.6): the two stats
  go through `stat_sync` and a `BigIntStats` object (0.4 us each) and the head stamp is built with
  `_js_str` of three BigInts (1.2 us); `lookup` (10.2 us against 3.5) is `new Set` plus `_js_m_sort`
  (1.25 us against 0.2 for `sorted(set())`), and `shard` reads the fingerprint through three
  `_js_get` and a key string through `_js_str` (0.63 us a shard). Regrouping the lookup by an array
  per shard (tried) moved it 0.5 us and was reverted.
- *Full refresh, first save, compaction*: the same helpers on the same objects (refresh's stats, the
  head's `dumpJsValue`, the cold index's row loop, whose floor J90-P5 measured).

**What closing it would take**: an emitter rule in the shape of J90-P6's guarded expansions for
`_js_put` / `_js_get` / `_js_list_at` of a list by an int, `Map.set`, `Map.has` and `Array.push` in
loop bodies (J90-P6 measured `_js_get` and `_js_list_at` alone as moving no path past its spread,
so it would need the writes too), a stat adapter that answers the three fields a head stamp reads
without building an object, and `new Set(xs).sort(cmpCodepoint)` of strings lowered to
`sorted(set(xs))`. Each is a compiler or adapter change with its own probe and fuzz, beyond this unit;
the compiled wheel meets the bar today on every platform that has one.

### The pure build against the hand-written Python, after J90-PF (#316 G4)

**What moved** (`tools/ts2py/RULES.md`, *J90-PF rules*; no answer changed, every conformance suite
compares the two runtimes as before). By where the time was, from profiles of each path against
9c6bc181 (cProfile for the callers, then unprofiled best-of-N timings of each piece, since the
profiler charged the collector's passes to whatever allocated next):

- *The collector* (an adapter, Python-only): the generated index makes every posting row and
  table a list or a Map, which CPython always tracks, where 9c6bc181 made tuples and dicts of
  atomic values that it untracks; the collector's passes over them were 18-21 ms of the 14-source
  build (measured with `gc.disable()` around the whole run: pure 435 -> 417 ms, hand 375 -> 376).
  The hot index shim's `refresh` and the cold index shim's `add` / `compact` now run with it off
  (inline, re-enabled only if it was on), as `no_gc` already did for the parses. (J90-PF2 took
  the hot index's back out: it moved the collections instead of saving them; *after J90-PF2*.)
- *The build* (TS respellings): `write` reuses the text `derive` printed each table's fingerprint
  from (`dumpIndex` of `{fingerprint, terms}` is the fingerprint's member, then the terms' own text);
  a native file is read twice, not three times (`parseNative` hands back the `front` it split); a
  term's `df` is its posting list's length after the push; `postings` is built in a loop; the count
  update goes through a local so the store is written inline.
- *The held query* (adapters and rules): the head's stamp and the directory's are each one `os.stat`
  answered as the string compared (`statStamp`, `statMtimeNs`), not a `BigIntStats` object read
  through three `_js_get`; `[...new Set(terms)].sort(cmpCodepoint)` is `sorted(set(terms))`;
  `[...byShard.keys()].sort((a, b) => a - b)` is `list.sort`; `shard`'s held-table test runs inline
  in `lookup`; the shim's `_dict` copies a plain Map's entries at once.
- *The open path and the full refresh*: `shardPath` joins its stem once; a listing's stat is one
  `statFile` adapter call; `endsWith('.md')` is `str.endswith`; a `-0` inside a string (`audit-0`)
  no longer sends a 180 KB head through the per-integer JSON hook; a dense shard of 513-2048
  characters takes the exact-ints scan.
- *Everywhere in loops*: `has`, `get` and `set` with an int key, `===` of two ints, `push`, stores
  and reads by an index, written inline under the helper's own guard (J90-P6's shape).
- *First save*: `JSON.stringify` of a list of plain values (the derived key) is `json.dumps`.

**Measured** (`bench/drive.py` as J90-RF ran it, scratch HOME; n = 7 interleaved fresh processes
per side, median [min..max] ms, macOS arm64, a loaded machine; hand = 9c6bc181, pure = this tree,
comp = this tree's mypyc wheel built locally; verdict = pure against hand's range).

| Path | 3.12 hand | 3.12 pure | 3.12 comp | 3.14 hand | 3.14 pure | 3.14 comp | verdict 3.12 / 3.14 |
|---|---|---|---|---|---|---|---|
| import | 94.7 [89.1..106.3] | 97.1 [91.2..98.1] | 98.2 | 89.7 [82.2..153.0] | 90.1 [84.5..97.3] | 91.0 | in / in |
| hot cold build | 407.7 [395.7..462.4] | 415.7 [399.9..420.0] | 365.6 | 392.7 [377.5..406.6] | **410.8** [397.0..418.2] | 368.5 | in / over (+4.6%) |
| hot open + query | 5.46 [4.7..6.0] | 5.88 [5.3..7.0] | **8.06** | 4.71 [4.3..6.0] | **6.15** [5.2..7.1] | 5.18 | in / over |
| hot held query x20 | 5.18 [5.0..5.6] | 5.19 [5.1..5.7] | 3.68 | 5.10 [4.9..5.7] | 5.34 [5.0..5.8] | 3.75 | in / in |
| hot full refresh | 15.39 [14.7..15.8] | **15.86** [14.9..16.4] | 14.64 | 14.76 [14.0..15.5] | **15.88** [14.6..18.6] | 14.28 | over (+3%) / over (+8%) |
| cold build | 85.44 [83.9..87.1] | **87.20** [82.9..110.3] | 47.18 | 81.63 [79.3..82.7] | 81.76 [78.8..82.5] | 54.17 | over (+2%) / in |
| cold query x20 | 36.42 | 20.74 | 13.12 | 30.60 | 22.57 | 13.50 | under / under |
| cold compact with keep | 51.47 [50.6..53.0] | **53.75** [52.3..56.5] | 34.18 | 49.79 [48.1..50.6] | **51.42** [49.7..52.5] | 36.17 | over (+4%) / over (+3%) |
| retention run | 1244.3 | 1237.9 | 960.7 | 1198.9 | 1186.4 | 956.6 | under / under |
| tier lines x5 | 1440.3 | 776.6 | 707.4 | 1547.5 | 777.6 | 722.4 | under / under |
| first `memory_save` | 33.97 | 31.25 | 24.11 | 32.15 | 30.70 | 25.03 | under / under |
| #204 bar recall p50 | 8.33 | 7.72 | 7.70 | 7.81 | 7.64 | 7.81 | under / under |

Against J90-RF's table: the build 457.8 -> 415.7 on 3.12, the held query 8.39 -> 5.19, the full
refresh 18.18 -> 15.86, first save 35.73 -> 31.25. Node's 14-source build, best of 7, three
alternating runs: 224.2 / 230.2 / 235.7 ms before, 189.3 / 190.2 / 194.9 after (one dump and one
file read fewer). **The compiled build is faster than its J90-RF wheel on every path but the 3.12
open path** (n = 5 against that wheel: 7.83 against 6.19; 3.14 5.81 against 6.07). Warm, step by
step, it is the same (refresh 0.72 against 0.73 ms, segments 3.04 against 3.06): the bench's open
path is one cold pass right after the build, and with the collector off for each refresh the
build's young collection lands in it (the wheel without that adapter: 6.50, its build 9 ms
slower); the other 0.9 ms is not isolated.

**What is still over, and why (profiles above).** Each remaining gap is the general helpers'
per-operation cost where 9c6bc181 used a C-level construct, not an algorithm: *build* 3.14 and the
*full refresh*: the derive loop's Map and list operations (35 ms of loop against 16 hand, now
inline where a rule proves the operation; 9c6bc181 counted with `Counter` and `dict.setdefault`),
`encodeSegments` (7.3 ms against 0.9: a destructuring generator and four guarded `===` per row),
and `dumpIndex`'s lift guard (2.8 ms a pass over 448 tables, the exactness check `json.dumps` alone
does not make); *open*: the head's checks and the exact-ints scan (about 20 us a head) and, in the
bench, the build's deferred collection; *compaction*: the per-token count and per-row filter, now
inline, still a guard per operation. Closing them would need either type facts for values read
from JSON and Maps (so a loop body could drop its guards; ts2py proves facts for locals and
parameters only), or C-level counterparts of the hand-written module's `Counter` / `setdefault`
idioms as runtime helpers with their own exactness proofs, or the compiled wheel, which meets the
bar on these paths today.

**Measured and not taken.** An explicit young collection at the end of a refresh (so the build pays
for its own collector work instead of whatever runs next): 3.12's open path went from 5.9 to 8.5-9.1
ms. The collector off around shard reads (`query`, `segments`): no change past the spread (the
parsed tables stay alive, so the deferred collection is the same work). The exact-ints scan for
every text past 128 characters: tier lines 3% slower (event lines carry one or two ints among
strings); past 512 with a comma every eight or fewer, tier lines are unchanged. One regex for the
scan: 7x slower than the translate-and-find it would replace. `array('q', ...)` as the lift guard of
`dumpIndex`: it admits `__index__` objects, so it is not exact.

**Sources researched** (each one the mechanism a gap above comes from):
- Function call cost against inline code in hot loops: the Python wiki's
  [Performance Tips](https://wiki.python.org/moin/PythonSpeed/PerformanceTips) ("function call
  overhead is large compared to other instructions"), and
  [What's New in Python 3.11](https://docs.python.org/3/whatsnew/3.11.html) (inlined Python calls
  and cheaper frames: 1-3% and 3-7% on pyperformance; subscript and call specializations "up to"
  10-25% and 20% per operation) with [PEP 659](https://peps.python.org/pep-0659/): the specializing
  interpreter speeds the helper calls and the hand-written code alike, which is why no interpreter
  version closes a per-operation gap (J90-P6 measured 3.11-3.14).
- Emitted code that reproduces another language's semantics pays a call and a type test per
  operator in inner loops: Transcrypt's design note on `a + b` as `__add__(a, b)`
  ([InfoQ](https://www.infoq.com/articles/transcrypt-python-javascript-compiler)) and PScript's
  ("the overhead to realize the more Pythonic behavior can have a negative impact on performance in
  tight loops", [PScript introduction](https://pscript.readthedocs.io/en/stable/intro.html)). The
  guarded expansions are this repository's answer: the helper's own first branch inline, the call
  only for the values it is for.
- Compiled attribute and container access: [mypyc's performance
  tips](https://mypyc.readthedocs.io/en/latest/performance_tips_and_tricks.html) (reading a dict,
  list indexing and `append` are fast compiled; interpreted classes and callable values are slow),
  which is why the compiled wheel meets the bar on every path and the pure build pays for the
  same operations.
- The collector: CPython's [garbage collector design
  notes](https://github.com/python/cpython/blob/main/InternalDocs/garbage_collector.md) (a young
  collection runs when allocations minus deallocations pass `threshold0`; tuples whose contents are
  untracked can be untracked, a list is always tracked).

### The pure build against the hand-written Python, after J90-PF2 (#316 G4)

**The collector is on again for a hot index refresh** (`storage/hotindex.py`; pinned by
`test_a_refresh_leaves_the_collector_on`, which fails on the J90-PF shim). J90-PF wrapped
`HotIndex.refresh` in `gc.disable()`. That saved no collector work. It only moved the work to
later operations. While the collector is off, CPython still counts allocations against
`threshold0` and still counts young collections against `threshold1` ([gc
module](https://docs.python.org/3/library/gc.html), *set_threshold*). The collections a refresh
owed therefore ran in whatever operation the caller ran next.

This was measured with a `gc.callbacks` timer on each bench path (n = 5, interleaved; collector ms
per path, median). Each comparison is with the collector off around `refresh` against on:

- **Compiled, 3.12.** The open path paid for a 2.6 ms middle-generation collection. The J90-PF
  wheel's open path took 7.51 ms; without that shim change it took 5.05 ms. The build's full
  collection (about 6 ms) was not saved either: it ran in the retention pass instead, which spent
  10.7 ms of collector time against 4.0.
- **Pure, 3.12.** The build spent 2.1 ms in the collector against 8.2, and the retention pass
  spent 9.1 ms against 2.4. Over the whole run, the collector took 119.3 ms against 115.6. The sum
  of all path medians was 2755.8 ms against 2753.2.
- **Pure, 3.14.** The interpreter was 3.14.5, whose collector is again 3.13's generational one
  ([gc module](https://docs.python.org/3/library/gc.html), *Changed in version 3.14.5*). Over the
  whole run, the collector took 108.4 ms against 102.6. The sum of the paths was 2660.0 ms against
  2666.8.

The cold index keeps its `gc.disable()` around `add` / `compact`. The collections it defers run
in the caller's next operation, as the Decision below measures (+1.3 to +1.75 ms on a recall after
a compaction or an add). With the collector left on there, 3.14 compaction took 52.5 ms against
50.7 (n = 7).

**Decision (the owner, 2026-11-18): the collector stays off around `ColdIndex.add` / `compact`,
and this is its cost.** J90-RR measured it on this branch against the same code with `_no_gc`
made a no-op, interleaved, n = 9 pure and n = 7 compiled (`gc_rr.py`, `gcdrive.py` in J90-RR's
scratch; quoted from J90-RR, not rerun in J90-RF2). No answer changes either way.

- **Gained: the writes are faster.** Compaction −2.7 ms pure 3.12, −4.5 ms compiled 3.12, −18 ms
  compiled 3.14. Over a long-lived server loop (30 rounds of add + query + recall, compaction every
  10) the total time is the same or better.
- **Paid: the caller's next operation runs the deferred collection.** A recall after a compaction
  +1.3 ms pure 3.12 (9.17 against 7.84) and +1.4 ms compiled 3.12; a recall after an add +1.75 ms
  compiled 3.14 (9.92 against 8.17). The worst single collector pause is larger: 16.4 against
  11.6 ms pure 3.12, 23.2 against 18.1 ms compiled 3.12, 16.9 against 7.5 ms compiled 3.14. Peak
  RSS is higher: +7 MB pure 3.12, +17.6 MB pure 3.14, +17 MB compiled 3.12, about 0 compiled 3.14.
- **Why this differs from the hot index**, where J90-PF2 removed the same wrapper: there it saved
  no time and only moved the cost to later operations; here the write itself gets faster and the
  total does not get worse.

**Measured and not taken.**

- **`gc.freeze()` / `gc.unfreeze()` at the end of a refresh.** This would reset the young count,
  but only by moving every object the process tracks, including the caller's, into the permanent
  generation and then back into the oldest. The [gc module](https://docs.python.org/3/library/gc.html)
  and the change it came from ([Instagram's copy-on-write
  fix](https://instagram-engineering.com/copy-on-write-friendly-python-garbage-collection-ad6ed5233ddf),
  [bpo-31558](https://bugs.python.org/issue31558)) describe it as a process-wide tool to call
  before `fork()`. A library should not change that for its host. `unfreeze` would also release
  objects the host had frozen itself.
- **A `Counter`-backed tally adapter for the derive's per-field token counts.** It made `derive`
  slower: 88 ms against 84 (3.14, phase timer). Of the build's 27,000 tokens, 25,000 occur once in
  their field. The `Map` the tally returns and the walk over it cost more than the counting saved.
- **`encoded.set(t, encodeSegments(r))` written through a local**, so that ts2py writes the
  statement `set` inline: no change (80.6 against 80.5 ms, micro, 3.14).
- **`encodeSegments` as an indexed loop:** 6.3 ms against 4.7 over the 8,285 calls of a real build.

**Measured** (`bench/drive.py` with a scratch HOME; n = 9 interleaved fresh processes per side;
median [min..max] ms; macOS arm64).

- **Load:** average 2.6 at the start and 3.4 at the end. An editor's language servers were running;
  no other suite was.
- **Sides:** hand = 9c6bc181, pure = this tree, comp = this tree's mypyc wheel.
- **Verdict:** each median against hand's range on the same version.

| Path | 3.12 hand | 3.12 pure | 3.12 comp | 3.14 hand | 3.14 pure | 3.14 comp | verdict pure / comp, 3.12; 3.14 |
|---|---|---|---|---|---|---|---|
| import | 90.4 [88.2..145.5] | 93.6 | 94.8 | 84.4 [82.0..111.8] | 87.6 | 87.8 | in / in; in / in |
| hot cold build | 398.5 [394.2..431.3] | 415.0 [405.7..439.5] | 363.9 | 384.2 [380.0..402.7] | **402.8** [399.5..417.9] | 360.5 | in (median +4.1%) / under; **over (+4.9%)** / under |
| hot open + query | 5.82 [4.5..6.3] | 5.39 | 4.85 | 5.33 [4.3..5.9] | 5.18 | 4.63 | in / in; in / in |
| hot held query x20 | 5.37 [5.0..5.6] | 5.26 | 3.76 | 5.33 [4.9..5.6] | 5.02 | 3.71 | in / under; in / under |
| hot full refresh | 14.74 [14.4..17.1] | 15.31 | 14.66 | 14.87 [14.0..15.6] | 15.09 | 13.83 | in / in; in / under |
| cold build | 84.36 [83.9..87.8] | 83.98 | 46.11 | 79.78 [78.6..90.0] | 80.31 | 50.10 | in / under; in / under |
| cold query x20 | 36.03 | 20.09 | 12.98 | 30.30 | 20.05 | 13.28 | under / under; under / under |
| cold compact with keep | 51.00 [50.5..54.0] | 51.91 | 33.07 | 49.13 [48.1..66.2] | 50.07 | 35.11 | in / under; in / under |
| retention run | 1236.1 | 1205.2 | 937.3 | 1179.1 | 1167.5 | 936.4 | under / under; under / under |
| tier lines x5 | 1417.4 | 776.6 | 705.9 | 1522.7 | 752.8 | 710.2 | under / under; under / under |
| first `memory_save` | 32.19 | 30.53 | 23.64 | 31.62 | 29.57 | 23.65 | under / under; under / under |
| #204 bar recall p50 | 8.22 | 7.76 | 7.66 | 7.61 | 7.27 | 7.61 | under / under; under / in |

**Against earlier wheels:**

- **The J90-PF wheel, same run.** Open + query took 7.10 ms on 3.12 (4.85 now) and 5.73 ms on 3.14
  (4.63 now). Its other paths were within this wheel's spread.
- **The J90-RF wheel, an earlier run (n = 7).** Its 3.12 open path took 5.62 ms against 4.68 for
  this shim, so J90-PF's unexplained 0.9 ms does not reproduce.
- **Node.** No TypeScript changed, so Node is unchanged: the 14-source build took 182.8, 188.0 and
  189.1 ms (best of 7, three runs).

**What is still over: the pure 14-source hot build.** On 3.14 it is over hand's range. On 3.12 it is
inside only because hand's range reaches its 431 ms outlier.

*Where the time goes.* Phase timers on 3.14, best of 6:

| Phase | hand (ms) | pure (ms) |
|---|---|---|
| parse | 213 | 223 |
| derive | 70 | 83 |
| write | 67 | 62 |
| total | 360 | 378 |

The parse runs the same shared code (603 against 619 ms under cProfile), so the gap is in
`derive`. A micro of `derive` alone (best of 15, 3.14), stubbing one piece at a time:

| `derive` micro | hand (ms) | pure (ms) |
|---|---|---|
| as written | 68.4 | 79.1 |
| tokenizing stubbed | 23.9 | 43.3 |
| fingerprints also stubbed | 16.5 | 32.3 |
| `encodeSegments` also stubbed | 13.7 | 26.6 |

The 13 ms left after those stubs is the loop's own per-operation guards:

- The same loop with every guard dropped (as if every type were proven) took 21.1 ms against 32.1
  and built the same postings.
- Dropping only the receiver tests ts2py could prove today (a `const` bound to `new Map()` or to an
  array literal) bought about 1 ms.
- An inline per-row test in place of `_js_rows`, for `for (const [i, a, b, c] of rows)` over a
  proven list, bought 0.7 ms of `encodeSegments`' 4.7.

This is the gap J90-PF and J90-P6 already named. PEP 659's adaptive specialization
([PEP 659](https://peps.python.org/pep-0659/)) already type-tests every dict read, list store and
int add inside the interpreter. Each Python-level guard in the generated code is extra work that
hand-written code does not do. mypyc compiles those operations to C
([performance tips](https://mypyc.readthedocs.io/en/latest/performance_tips_and_tricks.html)),
which is why the compiled build is 7-10% under hand on this path.

*The smallest change that would close it: element and return type facts in ts2py.* For example,
`tokenizeV2` returns a list of `str` (every push is a slice of a `str`), `tfs` holds only rows the
loop built itself, and a `for (let i = 0; i < n; i += 1)` counter is a safe int. With those facts
the derive loop could drop its key, receiver and index tests.

- **Estimated gain:** the bound above, about 11 ms of a 14-source build (2.7%). That would bring
  3.14 to about 392 ms, inside hand's range.
- **Estimated cost:** an interprocedural fact pass in `lower.rs`, with its own soundness proof for
  each fact (a `Map` reached from outside the module may hold kept keys; a list may be pushed a
  non-`str`). Judging by the size of `types.rs` and of J90-PF's rules, that is a unit of its own,
  not a single rule.


### The pure build after J91-1 (#341: type facts for guarded expansions)

**What J91-1 built** (`tools/ts2py/RULES.md`, *J91-1 rules*): three facts (`map`: a value `new Map()`
made; `int`: a safe int; `idx`: an int in `[0, 2**52]`), counted loops (`for (let i = L; i < B; i += S)`
whose variable is an index in its body), lengths as indices, exact `+` / `-` of two indices, and
guarded expansions that leave out each test an operand's fact answers. No TypeScript changed (a
`derive` respelling that let ts2py count its field loop was reverted: Node's `cold query x20` was
0.5 ms slower after it in three runs). Every conformance suite still compares the two runtimes.

**What it bought, where J90-PF2's bound said 11 ms.** That bound came from a `derive` micro with
tokenizing, fingerprints and `encodeSegments` stubbed. In the real build (phase timers, 3.14, best of
6) dropping EVERY guard of the derive loop by hand moved `derive` from 82 to 79-80 ms; hand's is 68.
Key tests alone were about 1 ms, receiver tests 0.5, index tests 0.5. The facts J91-1 proves take
about half of that bound (derive 82 to about 80). The element facts the brief named (`tokenizeV2`
returns `str`s; a Map the loop fills keeps its row shape) are inside that same 1.3 ms bound and need
more than the facts: `tokenizeV2` is called through its guarded entry (its argument, `text[field]`
of a parsed doc, is not proven a `str`), whose untyped body slices what the `pyNfkcLower` adapter
returns, of no proven type.

**Where the remaining gap is** (3.14, 14-source build, best of 6; callees timed inside `derive`):

| | hand (ms) | pure (ms) |
|---|---|---|
| `tokenizeV2` | 31.2 | 28.5 |
| `tokens` | 12.4 | 7.1 |
| shard hashing (8,285 terms) | 3.5 | 6.3 |
| `encodeSegments` (8,285 calls, 2.65 rows each) | 2.2 | 5.8 |
| fingerprints of 448 tables | 7.5 | 11.2 (lift guard 3.2 warm) |
| `derive`'s own loops | 14.8 | 24.2 |
| `derive` | 71 | 84 (wrappers included) |

Parse is about 6 ms over hand and write even. The loop gap is structural: hand counts tokens with
`collections.Counter`, whose `update` calls the C helper `_count_elements`
([Lib/collections/__init__.py](https://github.com/python/cpython/blob/main/Lib/collections/__init__.py)),
and fills postings with `dict.setdefault` and `Counter.update` of the keys, one C call each; the
generated loop does the same work one Python-level operation at a time. With every guard gone, the
loop alone measured 21.1 ms against hand's 13.7 (J90-PF2), so no type fact closes it. The adaptive
interpreter already specializes each of those operations ([PEP 659](https://peps.python.org/pep-0659/)),
and the compiled wheel, where mypyc compiles list and dict operations to C
([performance tips](https://mypyc.readthedocs.io/en/latest/performance_tips_and_tricks.html)), is
under hand on this path. `encodeSegments` is per-call overhead on tiny inputs (a guarded entry and a
typed body per call); a one-time element check per call costs more than the guards it would save.

**Measured** (`bench/drive.py` as J90-RR ran it, scratch HOME; n = 11 interleaved fresh processes
per side; median [min..max] ms; macOS arm64; a virtual machine was running, load 3.7 at the start
and 2.8 at the end; hand = 9c6bc181, main = a9ae1ff7, J91 = 9ce87c65, comp = each tree's mypyc wheel;
verdict = J91 pure against hand's range without hand's maximum).

| Path | 3.12 hand | 3.12 main | 3.12 J91 | comp main / J91 | verdict |
|---|---|---|---|---|---|
| import | 139.9 [95.8..157.4] | 101.8 | 99.7 | 108.5 / 109.7 | in |
| hot cold build | 393.8 [384.3..440.2] | 407.2 [398.6..414.0] | 404.6 [389.1..410.6] | 359.9 / 358.4 | in (median +2.7%) |
| hot open + query | 4.64 [4.2..5.2] | 5.06 | 5.07 | 4.53 / 5.08 | in |
| hot held query x20 | 4.95 [4.7..5.2] | 5.20 | 5.06 | 3.55 / 3.70 | in |
| hot full refresh | 14.48 [13.9..16.0] | 15.12 | 15.15 | 13.94 / 14.30 | **over** (+4.6%) |
| cold build | 83.76 [81.6..108.0] | 83.37 | 82.49 | 44.91 / 45.31 | in |
| cold query x20 | 35.72 | 19.81 | 19.52 | 12.65 / 12.81 | under |
| cold compact with keep | 50.73 [49.0..54.3] | 51.45 | 51.23 | 31.87 / 32.16 | in |
| retention run | 1230.1 | 1199.6 | 1199.4 | 928.6 / 930.7 | under |
| tier lines x5 | 1404.6 | 771.5 | 770.8 | 699.9 / 704.0 | under |
| first `memory_save` | 30.58 | 29.12 | 29.04 | 22.84 / 23.14 | under |
| #204 bar recall p50 | 7.84 | 7.51 | 7.51 | 7.43 / 7.51 | under |

| Path | 3.14 hand | 3.14 main | 3.14 J91 | comp main / J91 | verdict |
|---|---|---|---|---|---|
| import | 127.8 [89.5..149.7] | 93.9 | 93.0 | 103.7 / 103.7 | in |
| hot cold build | 380.7 [375.3..401.2] | 398.3 [385.5..412.7] | 394.1 [388.6..414.3] | 357.6 / 358.0 | **over** (+3.5%) |
| hot open + query | 4.36 [3.8..5.1] | 4.96 | 4.96 | 4.42 / 4.60 | **over** |
| hot held query x20 | 5.02 [4.6..5.2] | 5.05 | 5.11 | 3.67 / 3.73 | in |
| hot full refresh | 13.94 [13.6..42.8] | 14.77 | 14.90 | 13.82 / 14.15 | **over** |
| cold build | 79.01 [77.5..86.6] | 78.45 | 77.98 | 49.25 / 49.78 | in |
| cold query x20 | 29.77 | 19.94 | 19.43 | 13.03 / 13.16 | under |
| cold compact with keep | 47.88 [47.1..53.9] | 49.73 | 49.40 | 34.21 / 34.80 | **over** (+3.2%) |
| retention run | 1173.2 | 1163.7 | 1163.1 | 930.5 / 930.6 | under |
| tier lines x5 | 1513.2 | 752.3 | 751.6 | 705.5 / 714.3 | under |
| first `memory_save` | 30.23 | 28.92 | 28.75 | 22.75 / 22.95 | under |
| #204 bar recall p50 | 7.62 | 7.31 | 7.28 | 7.53 / 7.60 | under |

**Not closed.** The pure build is still over hand on the hot build (3.14), the hot open path
(3.14), the full refresh (both) and compaction (3.14). J91-1 moved the 3.14 build 4 ms (398.3 to
394.1 here; 395.6 to 391.2 on a quieter run of 9ce87c65's parent, n = 9); nothing else moved past
its spread. What would close the build is C-level counterparts of hand's idioms (a tally into a
`dict`, `setdefault`-and-append) as runtime helpers with their own exactness proofs, which #341
did not ask for. Node is unchanged: no TypeScript changed (n = 11: 14-source build 213.3 main,
213.4 J91).

**The compiled build: one small regression, not closed.** A compiled-only rerun (n = 15) puts every
path within its spread except the cold build, which is consistently about 0.5 ms slower: 45.20
[44.2..46.6] against 44.73 [43.9..47.1] on 3.12 and 49.80 [48.4..51.8] against 49.20 [48.5..55.2]
on 3.14, the same direction in all three runs that measured it (n = 9, 11, 15). The 3.14 full
refresh was 13.93 against 13.42 here and 13.71 against 13.49 at n = 11. The open path is not slower
(4.60 against 5.03 on 3.12). Not yet isolated: the generated code mypyc compiles differs only where a
guard was dropped or a counter is now a plain int `+`.

### The pure build after J91-2 (#341: exact runtime helpers, and mypyc's narrowing)

**Re-measured first** (`bench/drive.py` as J90-RR ran it, scratch HOME, n = 11 interleaved fresh
processes per side, load 1.52 at the start and 5.0 at the end with the VM running; 78f8d10c against
hand 9c6bc181; verdict against hand's range without its maximum). Really over: the hot build (3.12
+3.6%, 3.14 +4.4%), the full refresh (3.12 +4.9%, 3.14 +6.3%), the 3.14 open path (+2.6%) and the
3.14 compaction (+3.1%). The 3.12 open path and compaction were inside hand's range.

**What J91-2 built** (`tools/ts2py/RULES.md`, *J91-2 rules*): `hash_hex_int` for
`parseInt(<hash chain>.slice(0, N), 16)` (the shard hash: `derive` 80.4 to 78.6 ms, 3.14, best of
4 per process over 6 interleaved processes), a destructuring for-of over a proven list unpacked in
the loop without `_js_rows`' generator (`encodeSegments`' 8,285 calls 5.25 to 4.42 ms), and type
tests kept where J91-1's facts had dropped them (below). The other idioms were each built by hand in
the generated `derive` and measured there first; none was faster (RULES.md, *Measured and not
taken*): a `Counter` tally 79.7 against 79.0, a group-into helper 79.5, an inline `shardOf` memo
-0.5 ms, a per-call element check in `encodeSegments` 7.89 against 5.25 ms.

**The compiled regression J91-1 left: found and fixed.** J91-1's facts dropped `type(m) is _JsMap`,
`type(xs) is list` and `type(i) is int` from the guarded expansions. Those are the tests mypyc
narrows a value by. Every generated function is unannotated, so mypy does not check its body and a
value's only static type is what such a test narrows it to. With the test, mypyc reads `m._entries`
from the native struct; without it, mypyc does a generic `CPyObject_GetAttr`. This was checked in the
C that mypy 2.4.1's mypyc writes for a two-function module. A local annotation would type the value
too, but mypy refuses it in an unchecked function (`annotation-unchecked`), and the build's mypy
configuration is J90-P7's. J91-2 keeps every type test and drops only range and sign tests. Pure
cost: about 0.5 ms of `derive`. Compiled, n = 15 interleaved, load 1.49 at the start (main / J91-1
/ J91-2, median [min..max] ms):

| Path | 3.12 main | 3.12 J91-1 | 3.12 J91-2 | 3.14 main | 3.14 J91-1 | 3.14 J91-2 |
|---|---|---|---|---|---|---|
| cold build | 44.75 [42.3..46.2] | 45.59 [43.8..47.1] | 45.05 [43.6..45.9] | 49.39 [47.5..50.8] | 50.11 [49.0..51.3] | 49.74 [48.4..50.9] |
| cold compact with keep | 32.55 | 32.79 | 32.55 | 34.89 | 35.17 | 34.93 |
| cold query x20 | 12.48 | 12.73 | 12.52 | 12.88 | 13.00 | 12.84 |
| hot open + query | 5.00 [4.2..5.4] | 5.19 | 5.17 [4.5..5.5] | 4.98 [4.4..5.3] | 5.06 | 5.11 [4.2..5.4] |
| hot full refresh | 14.49 | 14.42 | 14.51 | 14.13 | 14.05 | 14.14 |

The cold build's +0.8 / +0.7 ms is now +0.3 / +0.35, inside main's spread. Compaction and cold query
are back to main. The open path and the full refresh were never apart beyond their spread: a 3.14
run of n = 11 before the fix put main 4.96, J91-1 4.98 and the fix 5.03 on the open path, and J91-1
13.42 against main 13.55 on the refresh.

**Measured** (n = 11 interleaved, load 1.30 at the start and 2.46 at the end; hand = 9c6bc181, main
= a9ae1ff7, J91-2 = 2a2284b6; comp = each tree's mypyc wheel; median [min..max] ms):

| Path | 3.12 hand | 3.12 main | 3.12 J91-2 | comp main / J91-2 | verdict |
|---|---|---|---|---|---|
| import | 143.61 [125.4..182.3] | 101.15 | 100.17 | 109.43 / 108.52 | under |
| hot cold build | 398.70 [393.5..437.6] | 410.73 [396.1..435.5] | 408.95 [401.9..465.2] | 362.60 / 360.79 | **over** (+2.6%) |
| hot open + query | 4.56 [4.3..5.4] | 5.06 | 5.10 [4.8..5.3] | 4.66 / 5.32 | **over** |
| hot held query x20 | 5.06 [4.8..5.4] | 5.23 | 5.18 | 3.58 / 3.67 | in |
| hot full refresh | 14.64 [14.3..15.3] | 15.17 | 15.37 [14.4..16.7] | 14.48 / 14.42 | **over** (+5.0%) |
| cold build | 84.21 [82.5..85.3] | 83.71 | 83.71 | 44.86 / 45.11 | in |
| cold query x20 | 35.62 | 19.89 | 20.16 | 12.52 / 12.62 | under |
| cold compact with keep | 51.03 [48.7..52.0] | 52.23 | 52.09 [51.6..76.6] | 32.51 / 32.71 | **over** (+2.1%) |
| retention run | 1231.65 | 1197.69 | 1194.82 | 926.63 / 927.24 | under |
| tier lines x5 | 1406.78 | 767.70 | 771.00 | 698.03 / 696.28 | under |
| first `memory_save` | 30.90 | 29.19 | 29.07 | 23.05 / 22.80 | under |
| #204 bar recall p50 | 8.01 | 7.42 | 7.49 | 7.43 / 7.45 | under |

| Path | 3.14 hand | 3.14 main | 3.14 J91-2 | comp main / J91-2 | verdict |
|---|---|---|---|---|---|
| import | 120.15 [114.3..201.0] | 94.84 | 91.85 | 103.66 / 100.34 | under |
| hot cold build | 381.99 [378.1..391.0] | 399.67 [396.7..407.4] | 398.07 [393.2..400.1] | 359.45 / 359.14 | **over** (+4.2%) |
| hot open + query | 4.80 [4.4..5.0] | 5.09 | 5.01 [4.8..5.2] | 4.52 / 4.89 | **over** (+4.5%) |
| hot held query x20 | 5.06 [4.7..5.4] | 5.12 | 5.06 | 3.68 / 3.79 | in |
| hot full refresh | 14.13 [13.4..15.3] | 15.25 | 15.17 [14.8..15.6] | 14.11 / 14.01 | **over** (+7.3%) |
| cold build | 79.18 [78.0..90.4] | 78.96 | 78.55 | 49.74 / 49.35 | in |
| cold query x20 | 29.72 | 19.81 | 19.83 | 13.03 / 12.90 | under |
| cold compact with keep | 48.59 [47.9..50.6] | 50.11 | 49.90 [49.6..50.6] | 34.78 / 34.73 | **over** (+2.7%) |
| retention run | 1169.35 | 1160.75 | 1154.17 | 929.47 / 929.34 | under |
| tier lines x5 | 1505.50 | 745.34 | 745.60 | 705.66 / 706.16 | under |
| first `memory_save` | 30.24 | 28.78 | 28.49 | 23.21 / 22.90 | under |
| #204 bar recall p50 | 7.55 | 7.24 | 7.24 | 7.49 / 7.54 | under |

The compiled open path (4.66 / 5.32 and 4.52 / 4.89 in this run) is not a regression: at n = 15 (the
table above) its three trees lie within each other's spread. Node is unchanged (no TypeScript
changed; n = 11, main / J91-2 dist: 14-source build 217.71 / 218.83, open 4.22 / 4.17, refresh
14.04 / 14.18, cold build 32.64 / 32.76, compaction 30.31 / 30.49).

**Not closed: the floor.** J91-2 moved `derive` about 1.5 ms (3.14, best of 4 per process: J91-1
79.8, J91-2 78.1). That is under 0.5% of the hot build, which is still over hand by 2.6% (3.12) and
4.2% (3.14). Where the rest of `derive`'s gap is (3.14; the generated `derive` edited by hand, one
change at a time, `/private/tmp/claude-501/j92/{ideal.py,mkexp.py}`):

- every guard and helper of the loops removed: 77.3 to 69.6 ms (the per-field work over
  `FIELD_BOOST`, an imported array no fact reaches, 2.5 of it);
- `_js_lifted`'s shape scan: 3.1 ms of `dumpIndex`'s 9.3 over 448 tables, a type scan of every
  item;
- `encodeSegments`' guarded compares: 4.4 ms against 1.8 for the same loop on plain ints.

A tight exact-JS `derive` with element facts assumed is 55-58 ms, against hand's 66-68. So the gap is
element facts (what `tokenizeV2` returns, what `tfs` and `words` hold, what an imported const array
is), not C helpers. Hand's C helpers do not beat plain Python here:

- `Counter.update` runs `_count_elements` in C ([Lib/collections/__init__.py](https://github.com/python/cpython/blob/main/Lib/collections/__init__.py)).
  Its loop still does a hash-keyed dict lookup and a generic `PyNumber_Add` per element
  ([Modules/_collectionsmodule.c](https://github.com/python/cpython/blob/main/Modules/_collectionsmodule.c)).
  With 25k of 27k tokens distinct, the saving is one interpreter dispatch per repeat, and building
  the rows pays it back per distinct term (measured above).
- The adaptive interpreter already specializes the plain loop's attribute and subscript operations
  per instruction ([PEP 659](https://peps.python.org/pep-0659/)).

The compiled wheel is the build where those operations are C. mypyc compiles operations on `Any`
values to generic ones; the docs give the reason: "Operations on erased types use generic
operations that work with arbitrary objects"
([using type annotations](https://mypyc.readthedocs.io/en/latest/using_type_annotations.html)).
Typed native-class attribute access is listed as fast
([performance tips](https://mypyc.readthedocs.io/en/latest/performance_tips_and_tricks.html)).
mypy does not check the bodies of unannotated functions without `--check-untyped-defs`
([command line](https://mypy.readthedocs.io/en/stable/command_line.html),
[annotation-unchecked](https://mypy.readthedocs.io/en/stable/error_code_list.html)).

The full refresh and the open path were not profiled into `derive`: neither rebuilds. Parse (6 ms
over hand on the build) is `extract_refs` and the YAML read, shared with hand.

### The pure build after J91-3 (#341: element and return facts; the open path and the full refresh)

**What J91-3 built** (`tools/ts2py/RULES.md`, *J91-3 rules*; pinned in
`tools/ts2py-bantamkit/tests/j93.rs`): sealed `own` lists, Maps and Sets keep what was put in
them; what a function returns is what every return proved, across the compiled modules (rounds of
the whole compile, so also through the `hotindex.ts` / `store.ts` cycle); a `str` contract on the
`pyNfkcLower` adapter row; a `g` match's `str`s; `a ?? b`; a for-of `const` narrowed by a guard;
and `_js_json_ints_exact` over a byte probe. In `derive` the token loop's `t`, the term loop's
`term` and the word loop's `w` are proven `str`s, so their eight key tests are gone; `shard_of` is
called through its typed body; `toks.length` is `len(toks)`. `derive` (3.14, best of 4 per process,
6 interleaved processes, `/private/tmp/claude-501/j93/vdrive.py`): 77.5 to 71.3 ms.

Found and fixed on the way: a `const` and a `let` of one name in two blocks of one function are one
Python binding, so the `const`'s key let a guard narrow the `let` past an assignment to it
(`let v = rows[1]; if (Array.isArray(v)) { v = opaque(5); v.length }`: Node `undefined`, Python a
TypeError). A binding is now narrowable only when nothing assigns it. No shipped module had the
shape: regenerating every module with the fix changed none.

**Measured and not taken**: `FIELD_BOOST` as a frozen constant across modules (an exported
constant every importer only reads), whose counted per-field loop the generated `derive` was edited
by hand to: 71.9 to 70.7 ms (3.14), about 0.3% of the build; it needs an escape analysis over every
importing module and over the hand-written Python that imports the generated constant. A
destructuring for-of over a sealed Map as `_entries.items()` (about 0.5 ms of `derive`): it needs
proof that the body cannot change the Map.

**The open path and the full refresh, profiled** (`/private/tmp/claude-501/j93/acc.py`: inclusive
time of each method over the 14 sources, best of 15 in one process after a build; hand 9c6bc181 and
J91-3; ms):

| Path, method | 3.12 hand | 3.12 J91-3 | 3.14 hand | 3.14 J91-3 |
|---|---|---|---|---|
| open + query, total | 3.60 | 4.15 | 3.43 | 4.18 |
| reading 70 shards (`readShard`) | 2.26 | 2.49 | 2.24 | 2.64 |
| of which `JSON.parse` / `_loads` | 1.37 | 1.55 | 1.38 | 1.49 |
| of which `new Map(entries(terms))` (`_js_map_entries`) | - | 0.10 | - | 0.27 |
| the 14 heads (`load` / `_load`) | 0.49 | 0.88 | 0.48 | 0.76 |
| full refresh, total | 12.55 | 13.18 | 12.29 | 12.82 |
| `write` | 5.28 | 5.89 | 5.54 | 5.73 |
| the tails' parse and checks (`_complete_tail`; hand: `_loads`) | 2.28 | 3.59 | 2.24 | 3.59 |
| the stat listing | 3.58 | 1.94 | 3.19 | 1.94 |
| `check` / `patch` | 0.85 | 1.25 | 0.88 | 1.20 |

Where the time goes, function by function: the JSON parse's integer check (the full refresh's 14
tails, 600 KB: 1.03 ms before J91-3's byte probe, 0.69 after; the decode itself is hand's, 2.20
against 2.17); the Map built from each shard's terms (`set(map(type, ...))` over the keys, the
copy, the digit scan: 0.28 ms for all 448 tables); the head's checks in `load` (each property a
`_js_get` dispatch, and `isCols`' per-element range loop over every doc, where hand takes `min` /
`max` at C speed); `write`'s property reads (J91-3 reads each family's prints once); the tails'
`files` loop (J91-3 narrows the for-of `const` `v` by `Array.isArray`, so its reads are list reads).

**Measured** (n = 11 interleaved fresh processes per side, each round started at a 1-minute load
of 1.5 or less: 1.19 to 1.50; hand = 9c6bc181, main = a9ae1ff7, J91-2 = b696340a, J91-3 = f5dbfe2f;
comp = each tree's mypyc wheel; median [min..max] ms; verdict = J91-3 pure against hand's range
without its maximum):

| Path | 3.12 hand | 3.12 main | 3.12 J91-2 | 3.12 J91-3 | comp main / J91-2 / J91-3 | verdict |
|---|---|---|---|---|---|---|
| import | 131.58 [86.2..144.8] | 94.75 | 93.72 | 93.63 | 104.96 / 104.45 / 103.73 | under |
| hot cold build | 416.06 [377.3..433.3] | 390.55 | 388.32 | 383.42 [379.1..396.3] | 348.29 / 347.56 / 347.64 | under |
| hot open + query | 4.27 [4.0..4.9] | 4.81 | 4.76 | 4.78 [4.6..4.9] | 4.28 / 4.80 / 4.87 | **over** (+12.1%) |
| hot held query x20 | 4.74 [4.6..4.8] | 5.02 | 4.95 | 5.03 [4.8..5.4] | 3.50 / 3.58 / 3.49 | **over** (+6.0%; main the same) |
| hot full refresh | 13.76 [13.3..14.6] | 14.63 | 14.74 | 14.24 [13.6..24.5] | 13.59 / 14.02 / 13.47 | **over** (+3.5%) |
| cold build | 81.23 [79.5..84.5] | 80.74 | 81.07 | 69.25 [68.6..71.0] | 43.93 / 43.70 / 41.93 | under |
| cold query x20 | 34.16 | 19.22 | 19.33 | 19.48 | 12.06 / 12.25 / 12.25 | under |
| cold compact with keep | 49.11 [47.4..51.8] | 51.10 | 50.35 | 45.17 [44.4..46.2] | 31.16 / 31.48 / 30.69 | under |
| retention run | 1198.88 | 1170.83 | 1169.36 | 1000.74 | 906.03 / 905.85 / 822.03 | under |
| tier lines x5 | 1361.00 | 734.75 | 734.75 | 742.18 | 668.19 / 672.78 / 671.74 | under |
| first `memory_save` | 29.51 | 28.13 | 28.08 | 27.63 | 21.39 / 21.45 / 21.40 | under |
| #204 bar recall p50 | 7.81 | 7.30 | 7.36 | 7.36 | 7.24 / 7.30 / 7.38 | under |

| Path | 3.14 hand | 3.14 main | 3.14 J91-2 | 3.14 J91-3 | comp main / J91-2 / J91-3 | verdict |
|---|---|---|---|---|---|---|
| import | 125.26 [78.2..171.0] | 89.55 | 88.89 | 88.68 | 100.83 / 101.95 / 98.99 | under |
| hot cold build | 371.39 [366.3..389.7] | 388.17 | 386.84 | 380.55 [376.8..403.5] | 349.69 / 349.56 / 344.12 | in (+2.5%) |
| hot open + query | 4.56 [4.3..5.0] | 4.63 | 4.72 | 4.81 [4.6..5.3] | 4.25 / 4.77 / 4.74 | **over** (+5.4%) |
| hot held query x20 | 5.02 [4.6..5.1] | 4.97 | 5.09 | 5.01 | 3.67 / 3.71 / 3.62 | in |
| hot full refresh | 13.77 [13.1..14.1] | 14.67 | 14.88 | 14.35 [13.5..15.4] | 13.46 / 13.39 / 13.36 | **over** (+4.2%) |
| cold build | 78.19 [77.0..82.9] | 78.23 | 77.84 | 65.73 [64.8..68.7] | 48.89 / 48.71 / 45.47 | under |
| cold query x20 | 29.27 | 19.53 | 19.58 | 19.57 | 12.70 / 12.64 / 12.63 | under |
| cold compact with keep | 47.99 [46.9..49.3] | 49.63 | 49.38 | 44.01 [43.4..45.4] | 34.26 / 33.99 / 32.56 | under |
| retention run | 1159.15 | 1148.63 | 1148.55 | 964.89 | 922.83 / 921.51 / 831.01 | under |
| tier lines x5 | 1468.50 | 727.26 | 727.00 | 728.29 | 685.79 / 690.68 / 691.85 | under |
| first `memory_save` | 29.42 | 27.85 | 27.74 | 27.02 | 22.09 / 21.99 / 21.71 | under |
| #204 bar recall p50 | 7.46 | 7.20 | 7.16 | 7.22 | 7.34 / 7.45 / 7.46 | under |

Against main, the cold build (-14% / -16%), compaction (-12% / -11%) and the retention run (-15% /
-16%) moved most (3.12 / 3.14): they parse the
same large JSON texts the byte probe now checks without a loop step per 16-digit string. The hot
build is under hand on 3.12 and inside hand's range on 3.14. Compiled, J91-3 is no slower than main
on any path beyond the spread; the open path's compiled 4.28 (main) against 4.80 / 4.87 is J91-1's
and J91-2's (n = 15 in *The pure build after J91-2*: the three trees inside each other's spread).

Node (TypeScript changed: three respellings; n = 11 and 15 interleaved, main a9ae1ff7 dist against
J91-3's): the build 208.30 / 208.30, the open path 4.17 / 4.22, the full refresh 13.50 / 13.68,
compaction 28.61 / 28.58 (n = 15). The refresh's 0.2 ms is the noise of identical code: an A/A run
(n = 11) put main's dist at 13.17, a byte-identical copy of it at 13.43 and J91-3's at 13.18; and
J91-3's dist with `write`'s old loop restored measured 13.53 against J91-3's 13.52 (n = 15).

**Not closed: the floor.** Open + query is over by 12.1% (3.12) and 5.4% (3.14), the full refresh
by 3.5% and 4.2%; in-process, 0.55 / 0.75 ms and 0.63 / 0.53 ms. Each piece is a fixed Python cost
of JS's semantics that hand does not pay:

- `JSON.parse` of a shard keeps a JS number exact: a text with no `-0` and no 16-digit integer
  token takes CPython's own integers, any other the per-token hook. CPython's scanner calls a
  `parse_int` hook through Python unless it is `int` itself
  ([Modules/_json.c](https://github.com/python/cpython/blob/main/Modules/_json.c),
  `_match_number_unicode`: `custom_func` is NULL only when `parse_int` is `PyLong_Type`), so the
  check runs first over every text, at about 1.1 ns a byte with the probe.
- `new Map(Object.entries(terms))` must answer a Map whose order is JS's (array-index keys first),
  so the keys are scanned for type and digits and the dict copied; hand returns the parsed dict.
- The head's checks read each property through `_js_get` (a JS property read: an own key or
  `undefined`), and `isCols` checks every doc's length and type in a counted loop where hand takes
  `min` and `max` of each column at C speed ([Python/bltinmodule.c](https://github.com/python/cpython/blob/main/Python/bltinmodule.c),
  `min_max`). The loop is the TypeScript's own (the fastest form in Node); taking `min` / `max`
  would need proof that no element is NaN, which `isIntList`'s `Number.isInteger` gives JS but not
  a fact ts2py reads.
- The adaptive interpreter specializes the loop's operations per instruction but still dispatches
  each ([PEP 659](https://peps.python.org/pep-0659/)); the 3.14 run here is 3.14.5, whose collector
  is 3.13's generational one again ([What's New in 3.14](https://docs.python.org/3.14/whatsnew/3.14.html),
  *Garbage collection*), so 3.14's larger `_js_map_entries` share (0.27 against 0.10 ms) is the
  collection the first allocation after a parse pays, not a different collector.

The compiled wheel answers the full refresh (13.47 / 13.36 against hand's 13.76 / 13.77); its open
path (4.87 / 4.74) is J91-1's and J91-2's, as above, and stays over hand's pure 4.27 / 4.56.

### The G5 divergences settled before generation (#316 G5, J93-2)

J93-1 (564bd499) pinned 46 inputs in 17 groups on which the hand-written `shiftwork.py` and
`shiftwork.ts` answered differently, `UNRULED`. J93-2 settled them by the owner's ruling of
2026-11-24, in BOTH runtimes; each is now an agreeing `settled/...` spec in `--suite shiftwork` or
`--suite shiftwork-draft` with a literal per side, red against the old side (J93-2's report lists
the red run):

- **A library caller's argument of the wrong kind** (groups 1–4, below the MCP layer, whose
  argument model refuses these first): `handoff_patch` not an object, `follow_ups` not a list, a
  follow-up item not an object, `agreements` not an object. Python raised out of
  `handoff.update`, `for item in follow_ups` or `change.get`; Node read the value as nothing and
  WROTE. Both now refuse before the lock, nothing written: `handoff_patch must be an object`,
  `follow_ups must be a list`, `follow_ups[<i>] must be an object`, `agreements must be an object`.
  `null` stays the empty value. A falsy value of the wrong kind (`0`, `""`, `[]`, `false`), which
  both used to write as empty, is refused the same way.
- **Over MCP** (groups 5–9): a follow-up id that is a list or an object answers the core's
  `nodes[<i>].id must be a string`, as a number id always did (Python raised `TypeError` out of a
  set; it now keys the graph by the unit for such an id, and only a string id is checked as
  `already a unit`, as on Node); a follow-up `brief_path` holding NUL or a lone surrogate is
  `names brief ..., which is not a file` (Node threw out of the file test); a follow-up
  `depends_on` or `touches` that is a string or an object is no dependency to the graph and is
  refused by the schema (`refused to write: ... is not of type 'array'`; Python iterated the
  string as characters); `agreements.adopt` that is not a list of strings, or `agreements.retire`
  that is not a list, is refused by that name (a retire item that is not a string keeps
  `no agreement reads <repr>`).
- **A NUL or a lone surrogate in a name** (groups 11–14, 16): a checkpoint path, on every tool,
  answers `checkpoint unreadable: its path holds a NUL or a lone surrogate, which no file name can
  hold`; a relay probe makes `clock_in` answer `relay probe of open question <q> holds a NUL or a
  lone surrogate, which no shell command can hold`, checked over every question before any probe
  runs; `shiftwork_draft` with `write` refuses a checkpoint or brief path holding one, or a brief
  text holding a lone surrogate, before its first file call (`... unwritable: its path holds ...`,
  `... unwritable: its text holds a lone surrogate, which UTF-8 cannot encode`). Python raised
  `ValueError` or `UnicodeEncodeError`; Node threw, or read, wrote or ran a U+FFFD-substituted name.
- **The ledger** (group 15): Node read `<checkpoint>.log.jsonl` through `toJs`, so a `frozen`
  line's `1.0`, `[1, 2.0]` or an integer past 2**53 was spelled `1`, `[1, 2]` or rounded, and a
  candidate's spent tokens were summed as doubles. It now keeps the `PyValue`s; the frozen
  sentence spells them as Python does and `experiment.spent` sums integers exactly (`bigint`). The
  job budget's route keeps JavaScript numbers on purpose: its arithmetic is the generated
  `jobbudget` on both sides (the J87-1F / J87-1G rows); the #324 hints read only strings off the
  ledger; retention archives the ledger's bytes. Each has an agreeing case.
- **A relay probe past `PROBE_TIMEOUT_S`** (group 17): Node's `spawnSync` now kills with SIGKILL,
  as `subprocess.run` does, so a probe that traps TERM no longer holds `clock_in` to its own end
  (measured by J93-2 on this machine: `trap '' TERM; sleep 45` returned at 30,066 ms on Node, where
  J93-1 measured 45,058; 30,315 ms on Python). The case takes about 30 s a side and runs only with `BANTAMKIT_CONFORMANCE_SLOW=1`.

J93-2F settled six more differences J93-2 found past the J93-1 list, under the same ruling, in
both runtimes, each an agreeing `settled/...` spec in `--suite shiftwork` with a literal per side,
red against ebe23bbb on the side it changed:

- **A non-finite figure on the ledger** (`"tokens": Infinity`, `1e400`, `NaN` or `-Infinity`, which
  only a hand edit writes) for a candidate whose `candidate_budget` caps that dimension. Python
  raised `OverflowError` / `ValueError` out of `int()` in `experiment.spent`; Node answered
  `spent: Infinity of 100` for infinity and read `NaN` as 0 and BRIEFED. The spend is unknown, so
  `spent` answers `None` / `null` for that dimension (never 0, never a number) and `clock_in`
  refuses `candidate <id> budget <dim> spent is not a finite number on the ledger; correct the ledger
  line or drop the candidate`. A dimension the budget does not cap is not read, and an
  `uncommitted` event annuls such a line as it annuls any other.
- **A follow-up `depends_on` item that is not a string** (`[["x"]]`, `[{}]`): Python raised
  `TypeError` (unhashable) filtering satisfied ids; only a string item is looked up now, so both
  answer the core's `nodes[<i>].depends_on must be a list of strings`, Node's sentence.
- **A follow-up `touches` item that is not a string**: Node handed the core the tagged `PyValue`'s
  inside, so `[["x"]]` printed `[{"t":"str","v":"x"}]`, `[{"a":1}]` printed `{}` and `[5]` threw
  `Do not know how to serialize a BigInt`. Node now hands each item over as plain JSON (`toJs`),
  so both print Python's spelling: `node F1 touches ["x"], which is not a plain relative path`,
  `{"a":1}`, `5`.
- **A relay probe holding a NUL or a lone surrogate, added at `clock_out`** through
  `handoff_patch.open_questions`: it was written, and every later `clock_in` refused. `clock_out`
  now refuses it before the lock, nothing written, with `clock_in`'s own sentence (`relay probe of
  open question <q> holds a NUL or a lone surrogate, which no shell command can hold`), per question
  in order after that question's missing-probe check.

J93-3 found two more differences that predate it, comparing the generated pure half with the
hand-written Python, and the owner ruled both **Python as Node** on 2026-11-27. The generated half
already answers Node's way on both sides; J93-4 pinned each as an agreeing `ruled-j93-3/*` spec with a
literal per side (`lib/shiftwork_j93.mjs`; `--suite shiftwork`, `--suite shiftwork-draft`), each red
under a mutation:

- **#324's review hint over a hand-edited ledger.** A clock-out line whose `agent_id` is not a string
  names the hint's `thread` as the JS number: `5.0` is `5`, and `2**60` is `1.152921504606847e+18`
  (Python wrote `5.0` and `1152921504606846976`). A line whose `unit` is `5` or `5.0` is a writer of
  unit `"5"` through `String(unit)`, so that unit's writes count: a reviewed member that shares a path
  with unit `"5"` reads `changed: true` (Python ignored the line: `changed: false`); `unit` 6 is
  the control and matches no unit. Only a hand edit
  writes either kind of line. Pinned `ruled-j93-3/review-hint-*`.
- **The roles a draft declares are sorted by UTF-16 code unit.** A ticket naming a role `job.roles`
  does not declare is refused `... declared is implementer, é, 😀, <U+FFFF>` (the roles `implementer`, `é`, U+FFFF and 😀 declared): the astral key before U+FFFF,
  as JavaScript's `sort` orders them (Python sorted by code point and put U+FFFF first). Pinned
  `ruled-j93-3/declared-roles-sort-by-utf16-code-unit`.

Each is a CHANGELOG entry (*Changed (Python)*, entries 35 and 36), measured on the 0.40.0 source,
on this tree and on Node.

J93-4R applied the owner's ruling of 2026-11-28 on J93-4's D1–D3, one principle for all three:
**resolve paths the way the OS does.** `runtime-ts/src/shiftworkhost.ts` and its three NOT-a-port
adapter rows are deleted; `repoRoot` and the follow-up brief's test are compiled in `shiftwork.ts`,
so both runtimes run one implementation (the divergence table's row `shiftwork` — a path through
`..` has each answer):

- **D1, a follow-up `brief_path` through a missing directory and `..`: Node as Python.** `root /
  brief` as `pathlib` joins it, `..` left to the OS: `briefs/nosuch/../F1.md` is not a file when
  `briefs/nosuch` does not exist (Node changed). Through a directory that exists it is the file.
- **D2, the repo root of a checkpoint path holding `..`: Python as Node.** The path is resolved
  first, then walked up to the nearest ancestor holding `.git`; `<dir>/sub` is not an ancestor of
  `<dir>/sub/../checkpoint.json`, so neither the relay probe nor the follow-up brief test runs there
  (Python changed).
- **D3, the path a draft's write-side OS error names: Python as Node.** As the caller gave it
  (`file//job.json`, `file/./b/a.md`); a message-only change in Python.

J93-4R found one more difference on the D1 path with no `..` in it: a trailing separator
(`briefs/F1.md/`). Python found it a file (`pathlib` drops the separator), Node refused it (the OS
answers ENOTDIR). The owner ruled it the same day under the same principle (J93-4S): **refused on
both sides** (Python changed). The brief is joined with `pyJoin`, its trailing separator put back,
and the OS asked about that path as given (`pyStatIsFile`, `os.stat` of the string rather than
`Path.is_file()`, which would drop the separator again). `briefs/F1.md/`, `briefs/F1.md//` and a
directory named `briefs/there/` are each refused `which is not a file`, pinned
`ruled-j93-4/follow-up-brief-*-trailing-separator*` with the sentence as a literal per side.

Group 10 is the ruling in the divergence table (`shiftwork` — a checkpoint nested 20,000 deep).
The weaknesses both runtimes share (no fsync, the stale-lock check-then-remove, the 30 s lock
loss, an unswept `.tmp`, a failed pid write, a `''` or `.` checkpoint) are not divergences and are
tracked as issue #351.

### G5 as it stands: the build, the emitter rule and the accepted speed gap (#316 G5, J93-D)

**What is generated.** `runtime-ts/src/shiftworkcore.ts` (the judgements over a checkpoint already
read) and `runtime-ts/src/shiftwork.ts` (the read, the ledger, the lock, the relay probe, `clock_in`,
`clock_out`, `status`, `plan_batches`, the draft's write) compile to
`_generated/shiftworkcore.py` and `_generated/shiftwork.py`. `bantamkit/shiftwork.py` is the
shim: the signatures, the constants, the boundary between native values and the generated code's
tagged ones (`_tag` / `_untag`, `RULES.md` *J93-P rules*), and the `time` attribute that stamps every
line. The hand-written 2,260-line module is gone.

**The compiled build counts.** The mypyc compile set is 25 modules: the 24 generated modules and
`_ts2py_runtime` (`tools/release/compiled_gate.py`'s `compile_set` over `_generated/`, run on this tree). With
`_ts2py_adapters`, which is never compiled, `_generated/` holds 26 modules besides `__init__`, so
`build_identity` answers `mypyc (25 compiled, 1 interpreted)` on the platform wheel and
`none (0 compiled, 26 interpreted)` on the pure wheel or a checkout (the pure answer run on this tree).
The platform wheel carries 26 extension files: one per compiled module and mypyc's group
library. The G4 numbers (23 and 24, 23 extensions) in the sections above were true when they were
measured; G5 added `shiftworkcore` and `shiftwork`. (G6 made it 36 and 37: *G6 as it stands*, below.)

**One emitter rule came out of the first compiled run (J93-PF, `tools/ts2py/RULES.md`).** mypyc 2.4.1
compiles a lambda made inside a generator expression so that the generator's variable is unbound
when the lambda runs (`UnboundLocalError`), where pure Python is right; the compiled gate caught it at
`_generated/shiftworkcore.py:320`. ts2py now binds the variable the lambda reads as a default
(`lambda u=u: ...`). Only that one line of `_generated/` moved. The rule's measurement, the
builtins that miscompile the same way and what it does not take are in `RULES.md`, *J93-PF*.

**The speed gap the owner accepted (J93-P, 52a04028; issue [#355](https://github.com/Ink01101011/bantamkit/issues/355)).**
The generated shiftwork is slightly slower than the hand-written 0.40 module on some paths.
J93-P's measurement (n=9 per tree, interleaved, machine load 3-5, 164 real checkpoints and the
largest, 80 KB), after its recursive fast pass at the tag boundary:

| Build | Against main's hand-written `shiftwork.py` |
|---|---|
| CPython 3.11, compiled | inside main's range on every path |
| CPython 3.12, compiled | over on draft write by +0.24 ms (+3.3%); marginal on draft dry (+0.04 ms) and on the largest status (+0.05 ms) |
| CPython 3.12, pure | +2.8 to 5% on the single-checkpoint paths; a quieter run (load about 2.7) was inside main's range on 9 of 13 paths |

About 97% of each path is `jsonschema`, identical in both trees. The remaining 0.05 to 0.3 ms is
the generic TypeScript spelling: `_js_get` on the tag's `t` and `v`, `_JsMap` literals, and the
interpreted `_ts2py_adapters` tag work. The owner accepted this sub-millisecond gap for 1.0.0 on
2026-11-29. Three candidate lowerings (a guarded expansion of `_js_get` on a literal key, a dict
literal for `new Map([[strlit, v], ...])`, and tag fast paths in a module mypyc compiles) are tracked in
[#355](https://github.com/Ink01101011/bantamkit/issues/355), after 1.0.0; each is an emitter change that
needs its own pins. The figures are J93-P's, measured by that unit and not re-run by the docs pass.

### The G6 rulings before generation (#316 G6, J94-2)

J94-1 (71567061) pinned 25 inputs on which the hand-written skill modules (`skillfile`,
`memory/skills`, `skillaudit`, `skillhost`, `skillinstall`, `skillmine`, `skillpromote`,
`skillreport`) and their TypeScript answered differently, `UNRULED` in `tools/conformance/lib/skill_j94.mjs`.
The owner ruled all 25 on 2026-11-29. The numbers are J94-1's (its report,
`.shiftwork/briefs-job94/J94-1-report.md`).

**Ruling 1, items 1–9, the `SKILL.md` frontmatter: Node as Python. Now agreeing.** `parseSkill`
(`runtime-ts/src/skillfile.ts`) refuses what `skillfile.parse_skill`'s PyYAML refuses, with the
reference's sentences, before and around the fact-file codec (which is unchanged: facts read as
before). Three rules, each run against the reference:

1. **Characters.** PyYAML's reader refuses a stream holding any character outside
   `Reader.NON_PRINTABLE`'s complement: NUL and the C0 controls but tab, LF and CR; DEL; the C1
   controls but U+0085; a lone surrogate; U+FFFE and U+FFFF. Such a frontmatter is `SKILL.md
   frontmatter is not a readable mapping` wherever the character stands (a value, a name, a
   comment). Swept over every code point to U+FFFF and five astral ones in a quoted and a plain
   value: the two runtimes agree on all 131,082 texts (J94-2's probe).
2. **Keys.** A key PyYAML resolves to no `str` (an int, a float, a null, a YAML 1.1 boolean, a
   date: `1`, `~`, `1.5`, `yes`, `Off`, `null`): at the top the frontmatter is unreadable; under
   `metadata` the answer is `SKILL.md metadata is not a mapping`, given after the name and the
   description are checked, as the reference checks them. The codec takes letter keys only, so
   such a nested key is read under a placeholder name and named afterwards.
3. **YAML 1.1 line breaks.** CR, U+0085, U+2028 and U+2029 break a line to PyYAML and are text to
   the codec. Where the break leaves PyYAML a line it cannot read (a plain scalar, a comment or a
   block scalar broken onto column 0 with no `key:` there, a document marker at column 0 inside
   quotes, `:` before the break, a node PyYAML refuses as the value of an empty key), the file is
   refused. A comment, or a value's start, cut by a break is read as the line PyYAML reads after
   it, when the codec reads that line (`description: # c<U+2028>- y` is `SKILL.md description is
   not a string` on both sides).

Pinned in `--suite skill-file`: the nine J94-1 specs are agreeing `parse/...` specs with a literal
and the sentence per side (`msgs`), and fifteen more (`parse/ps-in-description`,
`parse/top-level-yes-key`, `parse/metadata-int-key-and-no-name`, `parse/ls-in-double-quotes`, …).
`runtime-ts/test/skillfile.test.mjs` holds the three rules (`J94-2 ruling 1: …`); a mutation that
lets U+007F through, drops U+2028 from the breaks, or stops naming a `yes` metadata key turns
both red (J94-2's red proof).

**Rulings 2–4, Python as Node: ruled different until generation.** The hand-written Python is
not edited; the generated Python gives the port's answer. Each pin is `{ruled, until, py, nd}`,
`nd` the ruled answer; its `ruling:` case goes STALE (red) the day the generating unit lands, and
that unit flips it by deleting `ruled`, `until` and `py`, which leaves an agreeing spec whose
literal is `nd` on both sides.

| Item | Spec | Ruled answer (Node's) | Equal at |
|---|---|---|---|
| 10 | `dir/write-with-a-nul-in-the-name` | a NUL in a target path raises `TypeError` (`ERR_INVALID_ARG_VALUE`), not `ValueError` | J94-4 (`skillfile`) |
| 11 | `dir/undo-whose-backup-is-a-symlink` | the restored backup link is removed | J94-4 (`skillfile`) |
| 12 | `dir/write-state-number-shapes` | an integer at 2**53 in `skills-state.json` is written `9007199254740992.0` | J94-4 (`skillfile`) |
| 13 | `store/symlink-loop-entry` | a skill-dir symlink loop is skipped, not ELOOP out of the layer | J94-6 (`memory/skills`) |
| 14 | `roots/store-path-with-dot-dot` | `..` is collapsed in `skill_roots` (SUPERSEDED: see *Flipped* below; both answer the user root alone) | J94-6 (`memory/skills`) |
| 15 | `own-roots/cwd-with-dot-dot` | `..` is collapsed in `own_roots` | J94-9 (`skillreport`) |
| 16–21 | `link-path/dot-dot-segment`, `…/windows-drive-text`, `…/windows-unc-text`, `…/relative-two-parts`, `…/absolute-two-parts`, `…/one-part` | `link_path` collapses `..` and answers `.claude/skills/...` for every shape (no `IndexError`) | J94-8 (`skillpromote`) |
| 22 | `remove-dir/a-symlinked-skill` | a symlinked skill's `.old-<pid>-<n>` link is removed | J94-8 (`skillinstall`) |
| 23, 24 | `iso/before-year-1`, `iso/year-10000` | `iso` answers `toISOString`'s text outside years 1–9999 (no `OverflowError`) | J94-8 (`skillinstall`) |
| 25 | `case/repo-key-of-a-case-variant-root` | `repo_key` answers the on-disk case (`realpath.native`) | J94-8 (`skillmine`; equal when the generated `realpathSync.native` adapter answers the on-disk case, since `repo_key` ends with it; `touch/repo`'s own spelling is G7's) |

**Flipped, every one (J94-4 to J94-9).** Each pin above is now an agreeing `{nd}` spec: items
10–12 at J94-4, 13 at J94-6, 16–25 at J94-8, 15 at J94-9; none of the 279 specs in
`lib/skill_j94.mjs` carries `ruled`, `until` or `unruled` any more. Item 14 is the exception: J94-6 found the
difference was the harness (`path.join` collapsed the store path before `skillRoots` saw it), not
the runtimes; both keep `..` and answer the user root alone when handed the same string, and the
pin holds that answer. The owner accepted it on 2026-12-02 (Q1), in place of "`..` collapsed" for
item 14. Every other item moved the Python answer to Node's: `CHANGELOG.md`, *Changed (Python)*,
entries 47–55, and the migration note's rows 47–55, each run on the 0.40.0 source, this tree and
Node (J94-D). Item 14 moved neither runtime and has no entry.

**Found by J94-2, then ruled (owner ruling 2026-11-30, Python as Node, no PyYAML emulation; equal since J94-4).** A sweep of 255,764
generated frontmatters (J94-2's probe: every code point, 603 key shapes, 12,831 break shapes and
110,000 random ones, against the 71567061 port) found no input on which ruling 1 moved an answer
away from the reference, and these differences that were there before it, in the
other direction:
- a YAML 1.1 break where PyYAML reads on: PyYAML folds CR and U+0085 to a space in a quoted
  scalar, strips a trailing one, and folds a plain scalar's continuation (`x<U+2028>  y` is
  `x\u2028y` there); the port keeps the characters as text. A break inside a block scalar or a
  flow sequence, or one before a column-0 `key:` inside a plain scalar, is refused by the codec
  and read by PyYAML;
- the value of an empty key that PyYAML finds on lines the codec does not take (a comment line
  between `key:` and its nested mapping, a block scalar after a cut comment);
- a metadata key `__proto__` is dropped by the port's metadata copy (`md[k] =`) and kept by the
  reference;
- a metadata key the codec cannot lex and PyYAML reads as text (`0o17`, `"q"`, `a b`, `é`), refused
  by the port (the codec's #120 language);
- a key `2026-02-30` (an invalid date): the reference raises `ValueError` out of `parse_skill`, the
  port refuses the frontmatter.

The generated Python takes the port's answer on all five (J94-4): one case of each is an agreeing
`parse/j94-2a-…` to `parse/j94-2e-…` spec in `--suite skill-file`, and each is a CHANGELOG entry
(*Changed (Python)*, 42–46). The frontmatter sweep was rebuilt for G6 (J94-4, seeded) to compare
the generated Python with Node rather than PyYAML with the port: 124,896 frontmatters, 0 differ
(J94-4, and again after J94-4P's speed pass).

### G6 as it stands: the skill catalogue generated, the async halves kept, the adapters (#316 G6, J94-D)

**What is generated.** Eleven TypeScript sources compile in the G1-G6 call to
`_generated/skilllabel.py` (J94-3), `skillfile.py` (J94-4), `skillhost.py` and `skillaudit.py`
(J94-5), `skills.py` (`memory/skills.ts`, J94-6), `skilldraftcore.py` (J94-7),
`skillinstallcore.py`, `skillminecore.py` and `skillpromote.py` (J94-8), and `skillreport.py` and
`skillproposecore.py` (J94-9). The skill audit's report and the synchronous half of
`skill_propose` are generated too: `bantamkit/skillreport.py` and `bantamkit/skillpropose.py` are
shims, like the rest. Each public Python name stays in a hand-written shim under its old module
(`tools/ts2py/RULES.md` has what each shim converts): `bantamkit/skillfile.py`, `skillhost.py`,
`skillaudit.py`, `memory/skills.py`, `skilldraft.py`, `skillinstall.py`, `skillmine.py` (which also
re-exports `skilllabel`'s `tokenize_label` and stopwords), `skillpromote.py`, `skillreport.py` and
`skillpropose.py`. Two TypeScript modules exist only to be reached through an adapter row, not
compiled: `oserror.ts` (`isOsError`, J94-8) and `skillreportdeps.ts` (the `skillreportDeps` test
seam, J94-9).

**The async halves stay hand-written on both sides for 1.0.0 (owner ruling 2026-12-02, Q3).**
ts2py refuses `async`, `await` and the `client.ts` import, so four modules were split statement
for statement into a compiled synchronous core and an uncompiled half that awaits a drafter; the
TypeScript half re-exports its core (`export *`), so Node's importers still import the old module.
Support for `async` in ts2py is after 1.0.0. What stays hand-written:

> **J103-C1 (2026-12-11), superseding the ruling above (owner ruling R1, 2026-12-11).** ts2py now
> accepts `async` / `await` by erasure (`tools/ts2py/SUBSET.md`, *Async functions*;
> `tools/ts2py/RULES.md`, *J103-C1*): an `async function` or async method is a plain `def`,
> `await e` is `e`, and every async call, in its own module or across modules, must be the operand
> of `await`, or it is refused by name. No module below has moved yet: jobs G (`client.ts`) and H
> (these four halves) move them onto it; until they land, the table stands. No generated byte
> changed (the five regenerate commands rewrite `_generated/` unchanged).
>
> **J103-CX (2026-12-11), the review's fixes.** The review (J103-CR) found seven forms that
> compiled with an unawaited async call, so effects ran in a different order: an alias, an array,
> a pass-on to an unannotated parameter, a generic Promise alias, and an inline object type. It
> also found an adapter row that could leave out `promise = true` unchecked. Each is now refused
> by name (`tools/ts2py/RULES.md`, *J103-CX*; SUBSET.md says where a Promise-callable binding may
> still be read). Still no generated byte changed.
>
> **J103-U5 (2026-12-12), refusals narrowed by the receiver.** A method name read as a value
> and an async member called without `await` are now judged by what the receiver is declared or
> proven to be: a match array's `index` / `input`, a string-keyed record's `o['k']`, a declared
> type's data members, method names only in modules that can import the class, and a call on a
> declared nominal class whose method is sync (`tools/ts2py/RULES.md`, *U5-1* to *U5-5*;
> SUBSET.md, *A method read as a value*). Every such read is still `_js_get`, which refuses a
> method at run time. No generated byte changed.

> **J103-U6 (2026-12-13), builtins, bitwise operators, renamed imports, ASCII `/i`.** The
> compiler now lowers `startsWith` / `endsWith` with a position, `String.fromCharCode`,
> `Number.isSafeInteger`, `Object.is`, `Number.parseInt`, `Math.fround`, `unshift`, Map / Set
> `clear`, `matchAll` (a `g` literal, iterated at once), `replaceAll` of two strings,
> `toExponential()`, the operators `&` `|` `^` `~` `>>>` (ToInt32 / ToUint32; exact on proven
> BigInts), `import { a as b }`, and the `i` flag on an all-ASCII pattern (`tools/ts2py/RULES.md`,
> *U6-1* to *U6-8*; SUBSET.md, *Builtins* and *Expressions*). Only the vendored runtime
> (`_ts2py_runtime.py`) changed in `_generated/`: it gained the helpers. `Array.from` and the typed
> arrays' `.from` stay refused.

> **J103-UM1 (2026-12-13), the mixed sync/async mode, part 1.** R1 is amended (owner, 2026-12-12):
> async erasure stays the default, and a function an `[[async_kept]]` host row names is `async def`,
> reached from sync code only through an `[[async_boundary]]` function and the runtime's
> `_js_run_sync` (`tools/ts2py/SUBSET.md`, *Kept async functions and boundaries*; RULES.md,
> *UM1-1* to *UM1-4*). No bantamkit function has a row yet: only the vendored runtime changed in
> `_generated/` (it gained `_js_run_sync`).

> **J103-UM2 (2026-12-13), the mixed sync/async mode, part 2.** Inside a kept function the forms
> that run work at once are real concurrency, ordered as Node orders them: eager tasks,
> `Promise.all` / `allSettled` / `race`, `.then` / `.catch` / `.finally`, async arrows, `for await`
> (`tools/ts2py/SUBSET.md`, *Concurrent forms in kept functions*; RULES.md, *UM2-1* to *UM2-6*). In
> an erased function they stay refused, with a hint naming the rows to add. Still no bantamkit row:
> only `_ts2py_runtime.py` changed in `_generated/`.

> **J103-UM3 (2026-12-13), the mixed sync/async mode, part 3: host callbacks.** An async arrow (or
> a kept function) handed from sync code to a registration adapter's `[[async_callback]]`
> parameter is an `async def` the host awaits on its own loop; inside it every `await` of a kept
> function, a kept adapter or a Promise-callable binding is a real one (no `_js_run_sync`, no
> worker thread); every function from the callback down to the host's loop-bound call is kept
> (`tools/ts2py/SUBSET.md`, *Host callbacks*; RULES.md, *UM3-1* to *UM3-5*). Proven on a fixture
> shaped as `mcp/server.ts`'s prompt-sampling path; the MCP handlers themselves are job O's (*J103-UM3*
> below says what job O must do). No generated byte moved.

> **J103-UM4 (2026-12-13), the mixed sync/async mode, part 4: kept methods.** `[[async_kept]]` and
> `[[async_boundary]]` rows may name `Class.method`; a call through an interface is kept when every
> class that may answer it keeps the method (refused when mixed); a kept body may hand a
> Promise-callable to a constructor whose field only the class's kept methods read; no public
> method of an exported class becomes async (a private kept method behind a boundary method does)
> (`tools/ts2py/SUBSET.md`, *Kept methods*; RULES.md, *UM4-1* to *UM4-6*). Proven on a fixture
> shaped as the GetPrompt drafter chain; job O's recipe (*J103-UM3*, below) says what the
> TypeScript must change. No generated byte moved.

> **J103-UM5 (2026-12-13), the mixed sync/async mode, part 5: kept exports (owner ruling
> 2026-12-13).** An `[[async_kept]]` row may name an EXPORTED function or a public method of an
> exported class when it says what the Python public name is: `public = "boundary"` (a sync `def`
> generated over the private kept body `_js_kept_<name>`) or `public = "none"`. Another module
> imports the private name and awaits it for real from a kept function, a kept method or a host
> callback; across compile calls the exporter's own row is read through an adapter row, and a
> call that cannot see it is refused. No Python public name is async: the public Python name of
> an async TypeScript export is sync by ruling (`tools/ts2py/SUBSET.md`, *Kept exports*; RULES.md,
> *UM5-1* to *UM5-7*). Proven on a three-module fixture shaped as the GetPrompt chain (`mcp/server.ts`
> -> `skillpropose.ts` -> `skilldraft.ts`); job O's recipe (*J103-UM3*, below) is rewritten on it.
> The emitted runtime gained one helper (`_js_invoke_kept`); no generated product module moved.

> **J103-UX2 (2026-12-13), job U's compiler leftovers (row e).** Six items J103-U6 left or found
> (`tools/ts2py/RULES.md`, *UX2-1* to *UX2-6*; SUBSET.md, *Builtins* and *Expressions*):
> `x.toString(radix)` of a fraction or of a number past 2**53 answers V8's digits (it was refused
> at run time); `match` and `replace` with a `g` regex step past an empty match as `lastIndex`
> does (they took `finditer`'s / `sub`'s matches); ToNumber of a BigInt throws JS's TypeError (it
> raised AttributeError) and `slice`'s bounds are ToIntegerOrInfinity; `Array.from(items, mapFn?)`
> is lowered (the typed arrays' `.from` stay refused: a list is not a typed array as a value, and
> a mapFn arrow at module top level is refused as every arrow value there is); a function adapter
> row whose `module` is a TypeScript file the compiler can read answers its declared return type,
> so `parseArgs(...)['store']` and `originStat(p).present` are data reads once a lane declares
> those rows; the negation of a proven BigInt is a proven BigInt (`x ^ -1n`), and a BigInt left
> shift is exact up to V8's own limit (2**30 bits) and throws V8's RangeError past it. Only the
> vendored runtime (`_ts2py_runtime.py`) changed in `_generated/`. No bantamkit answer moved: none
> of the 69 `g` regexes of the generated modules can match the empty string, and the D2-D6 sweeps
> are equal.

> **J103-UX2 (2026-12-13), `BantamError` construction (row d).** The generated constructor of a
> `[[python_args]]` class starts with a one-frame path for a plain construction of a compiled
> class or of a hand-written subclass that defines neither `name` nor `message` (RULES.md,
> *UX2-7*; SUBSET.md, *A `[[python_args]]` class*). No field of the public surface moves (J103-U4's
> 2,952-field table, the 51-call error-face sweep and J103-UX's 11-shape `name` / `message` table
> are byte-equal). Pure Python: `BantamError('m')` 0.496 -> 0.169 us, raise and catch 0.571 ->
> 0.223 us, `TransportError('m')` 0.664 -> 0.299 us. It does not return to v0.40's 0.039 us: that
> class had no `__init__`, and since migration row 631 every instance holds `message` and `name`,
> which a Python `__init__` must write (0.107 us at the least, measured).

> **J103-UX2 (2026-12-13), `rank` (row c).** `Object.hasOwn(x, 'k')` of a name and `re.test(s)` of
> a proven string name are read inline for a plain object and an ASCII string (RULES.md, *UX2-8*).
> `rank` of 100 entries: pure 0.125 -> 0.114 ms (target 0.099, not met), compiled 0.069 -> 0.068 ms
> (target 0.066, not met). The remaining time is the per-entry helper calls the TypeScript's own
> steps lower to (`subscriptable`, `scoreValue`, `|| 0`, `sign *`, the two-key sort); RULES.md
> lists each with its measured share.

| Module | Node, not compiled (`runtime-ts/src`) | Python, hand-written in the shim |
|---|---|---|
| `skilldraft` | `Drafter`, `Unreachable`, `SamplingDrafter`, `EndpointDrafter`, `HostAgentDrafter`, `defaultChain`, `draft`, `improve` | `Unreachable`, the three drafters, `default_chain`, `draft`, `improve`: synchronous, each walk Node's walk over the generated pieces |
| `skillinstall` | `improveStep` | `improve_step`, with the private helpers only it reads |
| `skillmine` | `errorName`, `daily`, `dailyRun` | `error_name`, `daily`, `_daily` |
| `skillpropose` | `render`, `approveProposal`, `approveTune`, `approveSplit` | `render`, `_approve_proposal`, `_approve_tune`, `_approve_split`, with the readers only they use (`_int`, `_num`, `_strs`, `_arg`, `_records`, `_pending`, `_skills`, `_waiting`, `_tuning`, `_tune_kinds`, `_state`) |

The two halves of each are compared by the same suites as before (`--suite skill-draft`,
`skill-improve`, `skill-install`, `skill-miner`, `skill-propose`). Retention's child
(`storage/retention.py`'s `child_main`) calls `skillreport.daily` through the shim's name.

**The compiled build counts.** The mypyc compile set is 36 modules: the 35 generated modules and
`_ts2py_runtime` (`runtime-py/hatch_build.py`'s `compile_set` over `_generated/`, run on this tree).
With `_ts2py_adapters`, which is never compiled, `_generated/` holds 37 modules besides
`__init__`, so `build_identity` answers `mypyc (36 compiled, 1 interpreted)` on the platform wheel
(the compiled gate's probe at 3e164ecb and at 4fd20617: `36 of 36 compile-set modules from
extensions`) and `none (0 compiled, 37 interpreted)` on the pure wheel or a checkout (run on this
tree). The platform wheel carries 37 extension files: one per compiled module and mypyc's group
library. The G5 numbers above (25 and 26) were true at G5, and these at G6; G7's twelve modules
make them 48, 49 and 49 (*G7 as it stands*, below).

**Emitter rules.** G6 added eighteen, `RULES.md` G6-1 to G6-18, each pinned in
`tools/ts2py-bantamkit/tests/`: G6-1 and G6-2 (J94-4), G6-3 to G6-10 (J94-4P), G6-11 (J94-5), G6-12 and G6-13 (J94-5P),
G6-14 and G6-15 (J94-8), G6-16 and G6-17 (J94-7P), G6-18 (J94-9P: a template literal of five
parts or more whose every junction is safe is one `"".join` of its parts; it moved 26 generated
modules, every one holding such a template, and changed no answer). No generated module holds
a lambda inside a generator expression (J93-PF), checked per unit.

**Adapter rows (`tools/ts2py-bantamkit/ts2py.toml`, `adapters.py`).** 31 rows added and 6 removed
in G6 (`git diff 5928e146 HEAD -- tools/ts2py-bantamkit/ts2py.toml`; 171 rows before, 196 after).
Each row's reason and measurement is in `RULES.md` under the unit named:

| Row | Python | Faithful because | Unit |
|---|---|---|---|
| `parseFrontmatterCodec`, `isTextKey`, `wellFormed`, `FactParseError` (`memory/factfile.ts`) | the generated codec's functions; no PyYAML fallback | compiled from the same TypeScript | J94-4 |
| `parseJsonJs`, `dumpJsonJs` (`pyjson.ts`) | `json.loads` / `json.dumps` with `parse_json`'s refusals, no tagged tree unless an int past ±2^53 is present | `toJs` of the tags is that value | J94-4P |
| `Buffer.from(s, 'utf8')` | the strict UTF-8 encode first, the U+FFFD scan only on a lone surrogate | the strict encoder refuses exactly those code points | J94-4P |
| `fs.fsyncSync`, `fs.mkdirSync(p)`, `fs.writeSync(fd, buf, off, len)`, a NUL in any `node:fs` path | `os.fsync`, `os.mkdir(p, 0o777)`, one `os.write` of the slice; Node's `TypeError` sentence (`ERR_INVALID_ARG_VALUE`) | Node builtin | J94-4 |
| `fs.rmSync(p, {recursive, force})` | CORRECTED, see below | Node builtin | J94-4, J94-8 |
| `fs.realpathSync` | Node v26's JS `realpathSync` ported statement for statement (POSIX) | Node builtin | J94-5 |
| `fs.realpathSync.native` (emitter rule G6-11) | realpath(3) through ctypes | Node builtin; ruling 25 (the case-variant spelling) | J94-5 |
| `fs.readdirSync(p, {withFileTypes: true})`, `fs.Dirent` | `os.scandir`, the type from `is_symlink` / `is_dir` / `is_file` without following | Node builtin (`getDirents`) | J94-5 |
| `pyMark`, `pyStartsWithSpace`, `pyIsAlpha`, `pyHasAlnum`, `pyStartsWithAlpha`, `pyEndsWithAlpha` (`pysem.ts`, `contract = "bool"`) | `unicodedata.category(ch) in ('Mn', 'Mc')`, `s[:1].isspace()`, `ch.isalpha()`, `any(c.isalnum() for c in s)`, `s[:1].isalpha()`, `s[-1:].isalpha()` | Python is the reference | J94-3, J94-5, J94-5P |
| `frame` (`replynative.ts`) | `bantamkit.replynative.frame` | Python is the reference | J94-6 |
| `tmpdir` (`node:os`), `mkdtempSync` (`node:fs`) | TMPDIR, TMP, TEMP or `/tmp`, no writability test; `prefix` + six characters, `os.mkdir(path, 0o700)` | Node v26 / libuv on POSIX (Windows unmeasured) | J94-7 |
| `pyCut` (`pysem.ts`) | `s[:n]` | Python is the reference | J94-7P |
| `assignOwn` (`pyjson.ts`), `pyLstrip` (`pysem.ts`) | `target.update(source)`, `s.lstrip()` | Python is the reference | J94-8 |
| `isAgentId`, `TouchLog` (`touch/log.ts`), `findRepo`, `relPath` (`touch/repo.ts`) | the hand-written `touch.log` and `touch.repo` | Python is the reference (G7 generates them) | J94-8 |
| `isOsError` (`oserror.ts`) | any `OSError`, or a `_JsError` with a string `code` | an fs failure is CPython's `OSError` in the generated Python | J94-8 |
| `path.isAbsolute`, `fs.symlinkSync`, `fs.readlinkSync`, `Buffer.from(buffer)`, `fs.writeFileSync(path, buffer)` | `p[:1] == "/"`; `os.symlink`; `os.readlink`, decoded as `readdirSync` decodes; `bytes(buffer)`; the bytes with the `'utf8'` form's flags | Node builtin (Windows unmeasured) | J94-8 |
| `skillreportDeps` (`skillreportdeps.ts`, `methods = ["selectAdapter"]`) | the shim's `_select_seam(home)` | a test seam, as `retentionFs` | J94-9 |

The six rows removed are G3's for the skill layer (`SKILL_LAYER`, `SkillStore` and its methods,
`skillRoots`, `triggersEnabled`, `isSkillStore`, `fireOn`): since J94-6 the component imports
`./skills.js` inside the call.

**The six Unicode rows drift with the interpreter's tables.** `pyMark`, `pyIsAlpha`, `pyHasAlnum`,
`pyStartsWithAlpha` and `pyEndsWithAlpha` ask CPython's `unicodedata` (Unicode 15.0.0 on 3.12.13)
in Python and Node's `\p{…}` patterns (Unicode 17.0 on v26.13.0) on Node. Over every code point
but the surrogates, Node answers more letters, marks and letters-or-numbers than CPython, and every
code point that differs is unassigned in CPython's tables (J94-3, J94-5 and J94-5P swept them: 93 marks,
9,568 letters, 9,661 alphanumerics); `pyStartsWithSpace` does not drift (29 and 29). The skill
audit's site of this is the ruled row `str.isalpha()` against `\p{L}` in `skillaudit` in the
divergence table; no `SKILL.md` in the measured corpora holds such a code point.

**The `rmSync` correction (J94-8).** J94-4's port of Node's `binding.rmSync` stopped at the first
failed entry. Node calls libc++'s `std::filesystem::remove_all`, and libc++ clears the error code
at every directory entry, so a failed entry does not stop it: every other entry is removed, then
the walk's last failure (ENOTEMPTY when an entry stayed) is raised. Over a skill with a read-only
`references/` the J94-4 port left `SKILL.md` behind where Node, and the hand-written Python's
`rmtree(ignore_errors=True)`, removed it. J94-8 re-ported `_remove_all` from libc++'s
`remove_all_impl` (pinned in `j94_8.rs` against Node and by `--suite skill-install`
`remove-dir/a-read-only-skill`). No release shipped the J94-4 port.

**Two contract changes on the codec's rows (J94-4P, J94-7P).** `wellFormed` has `contract = "str"`:
a `str` with no surrogate code point is answered as it is (the strict UTF-8 encode, written inline
since J94-7P) and anything else goes to the compiled function, whose pattern matches none of such a
string's units. `isTextKey` has `contract = "bool"`, so a call is a proven `bool` with no
`_js_truthy`. Both are pinned against the compiled functions (`tests/j94_4p.rs`, 20,003 values for
`wellFormed`). `skilldraftcore.ts`, `skillinstallcore.ts` and `skillminecore.ts` now call factfile's
`wellFormed` for their `clean` (J94-7P, J94-8P), where each spelled the same lone-surrogate
replacement itself.

**An instrument followed the trigger switch (J94-6).** `memory/divergence.py`'s register of the env
names the writer's store resolution reads scans the generated body behind each memory shim; since
`memory/skills.py` became one, it finds `BANTAMKIT_SKILL_TRIGGERS` (#301), which the hand-written
layer read through `skillinstall` and never spelled there. `NOT_STORE_LEVERS` names it with the
reason it cannot move the store, and the third node of `test_memory_divergence.py` holds every name
in it to that: it must measurably move neither `bantamkit_store_root()` nor the writer's
`resolve_project_store()`, must still be one the scan finds, and must not also be registered as a
lever.

**Answers generation moved without a ruling, ruled 2026-12-02 (Q2, Q4, Q5, Q6): Python as Node.**
Each is pinned equal (a literal per side) except the library-only shapes, and each is a CHANGELOG
entry (*Changed (Python)*):

- Q2 (J94-6): a set-aside skill directory whose name holds a line feed (`a<LF>b.tmp-1-2`) is left
  out of the `[skill]` layer silently, as Node's `[\s\S]+` leaves it; the hand-written `.+` stopped
  at the line feed and listed it (`--suite skill-layer`
  `store/set-aside-names-with-line-terminators`; entry 57).
- Q4 (J94-7): the drafter's gate raises under an unusable TMPDIR (EACCES, ENOENT, ENOTDIR) instead
  of falling back; a record whose `evidence` or `pitfalls` is a number or a bool has none; tune
  counts print `0` / `true` / `false` (and `2`, `0`, `NaN` for `2.0`, `-0.0`, `nan`); the direct-API
  shapes Node's types exclude (`--suite skill-draft` `J94-7 edge: …`; entries 58–60 and 63).
- Q5 (J94-7, J94-8, J94-9): the drafts log, the proposals file, the audit record and the hand-off
  file are `path.join`'s, `..` and a leading `//` collapsed, so under a home spelled
  `<link>/../h` each is written under the lexical `h` (`J94-7 edge: …`, `--suite skill-miner`
  and `--suite skill-host` `paths/*`; entry 61).
- Q6 (J94-8, J94-9): `promoted: 0` counts as promoted in the `skills:` status line, and the
  library-only shapes (`live_auto` / `draft_candidate` of a non-mapping, `surface_key` of a whole
  float) answer as Node (`paths/status-line-promoted-falsy-values`; entries 62 and 63).

Q1 is item 14 above. Ruling 25's second site, the host's gather with a cwd that is a case variant
of the home, moved with `realpathSync.native` (J94-5; `--suite skill-host`
`case/gather-cwd-a-case-variant-of-the-home`; entry 56).

**Three differences the G6 review found (J94-R findings 4, 5 and 12; written down by J94-RF),
ruled by the owner on 2026-12-04.** Findings 4 and 12 are fixed by J94-OF; finding 5 lands with G7.

- Finding 4, FIXED (J94-OF), Python as Node: `improve_step` on a proposals record whose `evidence`
  is a number or a bool (predates G6). Python raised `TypeError`; Node skips the record. Reproduce
  (before): an installed skill whose `cluster` names a record `{"id": "c1", "evidence": 5}`, then
  `improve_step`: `for ev in (rec.get("evidence") or [])` (`skillinstall.py`) iterated the `5`;
  `skillinstall.ts` takes `[]` unless it is an array. Now an `evidence` that is not a list is no
  evidence on both sides, and the hand-written `improve_step` reads the generated
  `skillinstallcore` helpers Node's reads (`rows`, `ts_of`, `units_of`, `session_turns`, `strs`,
  `agent_of_use`, `slot_free`, `with_meta`, `with_step`, `proposal_of`, `steps_gate`) instead of
  private copies. Not reachable through `daily`: the miner rebuilds every record from its pieces
  and drops a previous record whose `evidence` is not a list, so `daily` never handed one to the
  step on either side (measured, J94-OF). Pinned by `--suite skill-improve`: `improve_step: J94-OF
  evidence <5, 1.5, true, false, "job1/U1", an object, null> is no evidence`, each with a literal
  per side holding it to the `[]` control, and `daily: J94-OF a record with evidence 5 never stops
  the improve step`; the number, float and `true` cases are red on the old Python. A seeded sweep
  of 1,712 malformed records, state entries and sources through `improve_step` found no other
  disagreement (J94-OF's report). Migration entry 64.
- Finding 5, RULED, landed in J95-4 (#316 G7, job95; *G7: the repository rulings*, below):
  `find_repo` on a cwd spelled in another case on a case-insensitive disk (predates G6). Python
  kept the spelling given (`os.path.realpath`), Node answers the on-disk spelling
  (`realpathSync.native`), so the repo top and the repo id differed. Ruling: both runtimes record
  the on-disk spelling, NFC-normalised. Reproduce (macOS, APFS): `git init <d>/Repo`, then
  `find_repo("<d>/repo")` answered top `<d>/repo`, id `00cae02f0d350f79` in Python and `findRepo`
  top `<d>/Repo`, id `066cd0e371f1b98f` in Node (J94-RF, one run); since J95-4 both answer
  `<d>/Repo` and `066cd0e371f1b98f`.
- Finding 12, FIXED (J94-OF), unmeasured on Windows: the Windows branch of the `fs.rmSync` adapter's
  `_remove_all` (`_ts2py_adapters.py`) decided directory-or-not from `os.lstat`'s mode, which is
  `S_IFDIR` for a directory junction, and recursed into it, so the junction's TARGET's contents
  were deleted where Node (MSVC's `remove_all`) removes only the junction. Now a name-surrogate
  reparse point (a junction, a symlink) is removed as the link and never entered (`RULES.md`, the
  `fs.rmSync` row). Reproduce on Windows: `mklink /J <d>\j <t>`, a file in `<t>`, then
  `rm_sync("<d>", {"recursive": True, "force": True})`, and look in `<t>`. Measured here only with
  faked `lstat` results (`runtime-py/tests/test_ts2py_rm_sync_windows.py`, red on the old walk);
  the real junction is `test_remove_all_a_real_junction_keeps_its_target`, skipped unless
  `os.name == "nt"`, so it is measured when the Windows CI job runs it.
- The same root cause in three more adapters, FIXED (J95-J, owner ruling 2026-12-04: fix before
  1.0.0), unmeasured on Windows: `Stats` from `lstatSync` answered a junction `isDirectory()` true
  (and `isSymbolicLink()` true), the `Dirent` of `readdirSync(p, {withFileTypes: true})` typed it a
  directory, and `rmSync(junction, {force: true})` raised IsADirectoryError. Node (libuv) calls a
  junction a symbolic link in all three. Now each tests `_nt_link` (`RULES.md`, the `Stats`,
  `Dirent` and `rmSync` rows); POSIX code paths are unchanged. Measured only with faked Windows
  results (`test_ts2py_rm_sync_windows.py`, red on the old code); the real junction is
  `test_a_real_junction_is_a_link_to_lstat_and_readdir`, skipped unless `os.name == "nt"`. On
  Windows this moves the generated `retention` walk and job scan, `skillfile`'s
  `replaceDirAtomic` / `rewriteDirAtomic` guard, `skillhost`'s and `skillaudit`'s walks off a
  junction, to Node's answer (none of them followed a junction on purpose in v0.40.0).

**Speed.** Each generating unit had a speed unit (J94-3P to J94-9P) that measured the generated
module against the hand-written one, interleaved, best of 7, pure and compiled with mypyc, and
fixed each cause where it lives (`RULES.md`, the `J94-<n>P` sections, with the tables). The rows
those units left above 1.3x, as they measured them (generated / hand-written, pure then compiled;
not re-run by this pass): `similarity` (40x40) 6.37x / 2.16x, `commit_subject` 3.45x / 1.66x,
`render_report` (60 skills) 3.04x / 1.25x, `proposals_bytes` 1.58x / 1.46x, `append_to_section`
1.74x / 1.31x, `mine` (150 pieces) 1.56x / 1.22x, `session_pieces` 1.37x / 1.09x,
`evidence_markdown` 1.39x / 0.82x and `keywords_of` 1.35x / 1.20x (`RULES.md`, *J94-6P*, *J94-8P*,
*J94-9P*), and `skillfile.validate` 1.64x / 1.31x (J94-4P's report). The owner accepted them for
1.0.0 on 2026-12-04; they are tracked after it in #357.

### G7: the status line answers accepted (#316 G7, J95-2)

`statusline.ts` is generated (`tools/ts2py/RULES.md`, *J95-2*); `bantamkit/statusline.py` is the
shim. Generation moved three answers of the hand-written Python to Node's, which J95-2 pinned as
compared cases (`--suite statusline`, the `(J95-2)` specs of `lib/g7_j95b.mjs`) without a ruling;
**the owner accepted all three as Node on 2026-12-04** (`.shiftwork/briefs-job95/J95-D.md`, item
1), so none is a row in the divergence table. No Node answer moved (the TypeScript is unchanged).
Each answer below was measured by J95-D on v0.40.0's Python (a worktree at the tag), on this tree
and through `status_line` over a scratch event log; red proof: v0.40.0's `statusline.py` loaded
in place of the shim answers each of the three cases apart from its pin
(`parse/a UTF-8 BOM before a record (J95-2)`, `parse/NaN and Infinity in a record (J95-2)`,
`render/a line nested 100,000 deep (J95-2)`), and this tree's shim answers each as pinned.

| Input (a line of the event log) | v0.40.0 Python | Python now (as Node) |
|---|---|---|
| a record line starting with a UTF-8 BOM | not a record (`bytes.decode` kept the BOM, `json.loads` refused the line): `parse` `[["b","ok"]]`; a log of that one line read `event log empty` | a record (`TextDecoder` drops the BOM): `[["memory_save","saved"],["b","ok"]]`; that log reads `Degraded 🟠 · 1 event · 1 problem · memory_save refused-budget` |
| `NaN`, `-Infinity` in a record | a record (`json.loads` reads them): `[["a","ok"],["b","ok"],["c","ok"]]`; a log of one such `refused-budget` line read `Degraded 🟠 · 1 event · 1 problem` | not a record (`JSON.parse` refuses them; `1e400` is still read): `[["c","ok"]]`; that log reads `event log empty` |
| a line nested past CPython's recursion limit (100,000 `[`) before a record | `RecursionError` out of `parse`, so the whole line was `bantamkit Unknown ⚪ · state unavailable` | that line is dropped: `bantamkit Degraded 🟠 · 1 event · 1 problem · memory_recall raised` |

Also moved, not a supported setup and not a case: `readTail` reads the size `fstat` reports, as
Node, not to EOF, so a FIFO as the event log reads `event log empty` (v0.40.0: `event log
unreadable`, measured with a writer on the FIFO) and `/dev/zero` `event log empty` (v0.40.0 read
it without end; J95-2's commit message, not re-measured). The Python answers that moved against v0.40.0 are row 76 of
`docs/python-1.0.0-migration.md`.

### G7: the touch log rulings (#316 G7, J95-3)

`touch/log.ts` and `touch/context.ts` are generated (`tools/ts2py/RULES.md`, *J95-3*). J95-3's
three-way sweep (the hand-written Python, the generated Python, Node) found three answers where the
hand-written `touch/log.py` stood apart from Node; the owner ruled all three Python as Node on
2026-12-04 (Q17-Q19), so none is a row in the divergence table. Each is a compared case in
`--suite touch-log` (the `(J95-3)` specs of `lib/g7_j95b.mjs`), red with the hand-written module
back:

- Q17, the bound's cut: a bounding fold compares a row's `ts` with the cut by code point. The
  hand-written `bound_body` had gone through `storage.logsegment._is_old`, generated since J88-2
  and so by UTF-16 unit; the two part only when one `ts` holds a character above U+FFFF and the
  other one in U+E000-U+FFFF. 0.40.0 compared by code point, so against the release no byte moves.
- Q18, `tail`: a row whose `seq` the parser reads as an integral float (`1e20`, `-0`) is kept.
- Q19, `current_seq`: a counter file `{"seq":3.0}` answers 3 and `{"seq":1e20}` answers 1e20, not 0.

Q18 and Q19 moved Python answers against 0.40.0 (`python-1.0.0-migration.md`, row 65); no Node
answer moved.

### G7: the reply-native and touch-summary rulings (#316 G7, J95-1C)

`touch/refs.ts`, `replynative.ts` and `touch/summary.ts` are generated (`tools/ts2py/RULES.md`,
*J95-1C*). J95-1B's sweep pinned four of their differences UNRULED; the owner ruled all four on
2026-12-04, so none is a row in the divergence table. Each is a compared case in
`--suite reply-native` / `--suite touch-summary` (the specs of `lib/g7_j95b.mjs` under the J95-1C
comments), red with the hand-written module back on the side that moved:

- Q9, `frame`'s single-quote rule: a quoted span of two or more CODE POINTS is blanked, so `'😀'`
  (one character) stays. Python's answer; Node moved (it counted UTF-16 units and blanked it).
- Q11, `statusLine`: a `reply-native.json` record not of the written shape, or not strict UTF-8,
  reads `reply-native: the last record is unreadable` on both. Python moved on `lang: null` with
  `mode: fixed`, `parts` a string, `mode: null` and `rawLang: false` (it rendered `None` /
  `False`); Node moved on those but `parts` a string, and on a missing `lang` with `fixed` and on
  an invalid UTF-8 byte inside a value (it rendered `undefined` / U+FFFD).
- Q8, the `capBytes` half: `capBytes` never refuses a lone surrogate; it counts as U+FFFD's three
  bytes, so `lastSessionLine` / `compactLine` naming such a path answer a line on both. Python
  moved (it raised UnicodeEncodeError). The SessionStart hook process kept dropping that line on
  Python until J95-F (`session-start/after-a-lone-low-surrogate-row`, ruled 2026-12-05 as Node and
  landed there: *G7: the owner rulings of 2026-12-05 landed*).
- Q10, `lastSessionLine` with a `now` that is not a ledger stamp: both throw
  `RangeError: not a ledger timestamp: "<now>"` (in Python a ValueError subclass). Node moved (it
  answered `NaN d ago`); Python's sentence moved from single to double quotes around the stamp.

The J95-1C three-way sweep (0.40.0's hand-written Python at 015f1862, the generated Python, Node;
three seeds of 400 calls per function over `rn.*`, `refs.*`, `sum.*`) found no difference between
the generated Python and Node but `rn.mode` given a lone surrogate directly (the shim's S7
replacement; Node's env never holds one), and every generated-vs-hand-written difference in one
of the rulings above.

### G7: the repository rulings (#316 G7, J95-4)

`touch/repo.ts` and `touch/bashturn.ts` are generated (`tools/ts2py/RULES.md`, *J95-4*);
`touch/repo.py` and `touch/bashturn.py` are shims that keep the Python surface (`Repo` the frozen
dataclass, a snapshot a `dict`). The owner's rulings of 2026-12-04 that landed with them, each a
compared case with a literal per side, red with the old answer back on the side that moved:

- Q1, the spelling: `findRepo` / `find_repo` and `relPath` / `relpath` answer the on-disk letter
  case (Python's realpath is the `realpathSync.native` adapter, realpath(3)), `relPath`'s answer is
  NFC-normalised, and a `.git` file's BOM is stripped (the generated `trim`). `--suite hooks`
  `post-edit/file-path-in-another-case`, `cwd-in-another-case`, `gitfile-with-a-bom` (Python
  moved) and `nfd-name-on-disk-given-nfc` (Node moved). Data: a canonical cwd's repo id is
  unchanged (65 checkouts under `~/Documents`, the hand-written id against the generated one: 0
  moved); of the 39 real touch logs (copies), 23 are the id of a canonical top and 0 the id of a
  case variant of one (J95-4, re-measured). A user who opened a session from a case-variant cwd
  before 1.0.0 has that history under the variant's id; it is not migrated. Linux (a
  case-sensitive disk: the variant spelling does not exist, so nothing moves) and Windows (NTFS is
  case-insensitive; `realpathSync.native` there is `GetFinalPathNameByHandleW`, which the adapter
  does not call: `repo_id` upper-cases the drive letter, the rest of the path is unmeasured) are
  unmeasured.
- Q7, a lone surrogate: `relPath` answers null for a file name holding a lone surrogate, high or
  low, so no touch row is written (`post-edit/name-lone-high-surrogate`: Node moved;
  `post-edit/name-lone-low-surrogate`: both moved, the sides still agree). A row already in a log
  is still read back: `session-start/after-a-lone-low-surrogate-row` was UNRULED; ruled 2026-12-05 as
  Node and landed in J95-F (Python injects the touch line, as Node does).
- Q13 policy (a), a probe that times out: `git --version` running past `GIT_TIMEOUT_MS` answers
  false and is kept `GIT_PROBE_TIMEOUT_TTL_S` (60 s), in memory and in `git-probe.json` as
  `{"key", "timeout": true}` (no `ok`: a reader from before the ruling ignores it). A spawn error
  or a signal is still never kept (#347). `--suite touch-probe-retry` (both moved: each retried at
  once before).
- Q14, `headPrint` reads `.git/HEAD` raw: a CR inside it is a byte of the ref name (Python moved;
  it read with universal newlines). `--suite touch-refs` `headPrint/HEAD with a CR inside`.
- Q15, `git()` answers null above 64 MiB (`GIT_MAX_BUFFER`, Node's `maxBuffer`) on both; Python
  reads at most the cap from each stream, then kills and reaps the child (Python moved: it read
  any size). `--suite touch-refs` `git/output over 64 MiB`.

The J95-4 three-way sweep (0.40.0's hand-written Python at 015f1862, the generated Python, Node;
three seeds of 400 calls each of `find_repo`, `relpath`, `git`, `head_print`, `snapshot`,
`changed`, `load_turn`, `save_turn` over case variants, NFD/NFC, a BOM'd worktree, a linked
worktree, a symlinked top, a bare repo, lone surrogates and NULs) found every generated-vs-hand-
written difference in Q1, Q7 or Q14 but four, which the shims keep as the hand-written module
answered and which are pinned UNRULED (`lib/g7_j95b.mjs`, the `(J95-4)` specs; owner questions):
F1 a cwd or path holding a NUL, or a cwd the OS cannot encode, is no repository in Python
(`touch-refs`); F2 `changed` compares entries with Python `!=` (`true` equals `1`, a `null` entry
an absent one), F3 `save_turn` writes integer-like keys in code-point order, F4 `load_turn` reads
`NaN` and keeps the file's key order (`touch-turn`). No hook answer moves on F3 or F4 (`changed`
sorts its paths). **Ruled 2026-12-05 as Node (F1-F4), landed in J95-F**: the shims' holds are gone
(*G7: the owner rulings of 2026-12-05 landed*).

### G7: the touch graph rulings (#316 G7, J95-5)

`touch/graph.ts` and `touch/recallfile.ts` are generated (`tools/ts2py/RULES.md`, *J95-5*);
`touch/graph.py` and `touch/recallfile.py` are shims that keep the Python surface (`TouchGraph`
over a `Repo`, `build_strong` / `build_weak` answering `dict`s, `last_touch` a tuple). The adapter
rows `fileLinks`, `QUERY_IGNORED` and `RECALL_NEEDS_QUERY_OR_FILE` are gone: the generated memory
component calls the generated `file_links`. `touch/index.ts` stays the hand-written
`touch/__init__.py` (its stem clashes with `storage/index.ts` in the one ts2py call; a barrel
holds no behaviour).

- Q8, the `sha16Text` half (owner ruling of 2026-12-04; J95-1C landed `capBytes`): `sha16Text`
  never refuses a lone surrogate, high or low; it hashes as U+FFFD (EF BF BD). Python moved (the
  hand-written `sha16_text` raised UnicodeEncodeError, as 0.40.0's does); Node did not (0.40.0's
  `update(text, 'utf8')` and this tree's `update(Buffer.from(text, 'utf8'))` write the same
  bytes). `--suite touch-graph` `sha16Text/a lone surrogate` and `sha16Text/a lone low surrogate
  U+DC80 (J95-5)`. Its one caller is `strongPrint` (`dumpIndex` of the graph version,
  `headPrint`, read as UTF-8 since Q14, and each layer's index print); whether an index print can
  hold a lone surrogate was not measured. On the real graph files below no print moved.

The graph cache is unchanged: on copies of the 34 real `~/.bantamkit/graph/<id>.json` files and
their 78 touch logs (J95-5 scratch `real/`), 0.40.0's hand-written Python (at 015f1862 and at
494d1221), the generated Python and Node read every file as shaped, re-dump it to its own bytes,
build the same weak half and weak print; for the one whose repository is on this machine (2,315
files, 134 strong edges, 1,851 touch rows), `load` cached, again, from nothing and again gives
the same data, file bytes (the strong print masked: it hashes the hot index's directory, which is
per side), rewrite decisions and prints on all four. 4,190 direct calls over the same logs
(`buildWeak`, `lastTouch`, `linkedNames`) answered alike on all four.

The J95-5 three-way sweep (seeds 101, 202, 303; 1,000 calls of each of `sha16Text`, `buildWeak`,
`buildStrong`, `normalizeFile`, `lastTouch`, `linkedNames`, `ambiguous`, `historyLine`) found the
generated Python equal to Node on every call, and the hand-written Python apart in Q8 and in two
`linkedNames` findings, which the shim keeps and `lib/g7_j95b.mjs` pins UNRULED (the `(J95-5)`
specs in `touch-graph`; owner questions): F5 a `now` that is not a ledger stamp raises ValueError
in Python, Node answers with every weak weight NaN; F6 a graph whose `strong` / `weak` is not a
mapping, whose strong entry for the path is not iterable, or whose weak entry is a non-empty
non-mapping raises in Python (AttributeError, TypeError), Node reads no edge from it. F5 cannot
reach a tool (`fileLinks` passes the current time). F6 can: a hand-edited cache file whose prints
still match (`shaped` checks only that `strong` and `weak` are objects) with `"strong":
{"a.ts": 5}` or `"weak": {"a.ts": ["f1"]}` made 0.40.0's and the pre-J95-5 Python
`memory_recall({file: "a.ts"})` raise (TypeError, AttributeError) where Node answered `No memory
is linked to a.ts.`; through the generated `file_links` Python now answers as Node. **Ruled
2026-12-05 as Node (F5, F6), landed in J95-F**: the direct-call refusals are gone too.

### G7: the native resolver split (#316 G7, J95-6)

`hooknative.ts` is split out of `hookadapter.ts` and generated (`tools/ts2py/RULES.md`, *J95-6*):
`realDir`, the native resolver (`resolveNativeMemory`, `nativeMemoryDir`, `readableFile`) and A's
export into the host's native memory. `storage/tiers.ts` imports `nativeMemoryDir` from it, so the
capability tiers no longer import the hook dispatcher and no G7 module is in an import cycle (the
14-module component `hookadapter` / `storage/tiers` / the skill modules is gone). The adapter row
`nativeMemoryDir` is gone; `message` (`hookmessage.ts`, not compiled) is a row, so the ruled
`nativeError` sentence stays per side. `bantamkit/hooknative.py` is the shim; every moved name stays
importable from `bantamkit.hookadapter`. The mirror stays in `hookadapter` (J95-7).

- Q1, the `realDir` half (owner ruling of 2026-12-04; J95-4 landed `findRepo` / `relPath`):
  `realDir` answers the directory as the disk spells it (realpath(3)). Python moved (0.40.0's
  `_real_dir` was `os.path.realpath`, the spelling given); Node did not. At a cwd = HOME spelled in
  another case, or NFC where the disk holds NFD, the hook now reads the profile store and the
  project store as one, as Node does (migration row 69). An absolute directory is not
  NFC-normalised: Node's profile root comes from HOME as given, so normalising would split the
  store from itself on Node.

The J95-6 three-way sweep (0.40.0's hand-written Python at 015f1862, the generated Python through
the shim, Node; seeds 101, 202, 303, 404; 1,200 calls of each of `realDir`, `readableFile`,
`resolveNativeMemory`, `nativeMemoryDir`, `collapseWhitespace`, the fact text, the index line and
`exportToNative` over a bed of case and NFD variants, links, a dangling link, an unreadable
`MEMORY.md`, `settings.json` variants and the override) found the shim apart from the hand-written
Python only in Q1 (263 `realDir` calls, each a case or normalisation variant of an existing
directory). Where the generated code alone would have moved a Python answer to Node's without a
ruling, the shim kept the hand-written one, pinned UNRULED until the owner ruled S1-S5 as Node on
2026-12-05 (landed in J95-F; `lib/g7_j95b.mjs`, the `(J95-6)` specs in `storage-tiers`): S1 `realDir` of a path that does not resolve (a dangling link
answers its target in Python, the link in Node; 180 calls with S2); S2 a NUL or an unencodable lone
surrogate (Python ValueError / UnicodeEncodeError, Node the path); S3 the override or
`autoMemoryDirectory` edged with U+0085 / U+001C-U+001F (Python strips) or U+FEFF (Node trims); S4
a `settings.json` holding `NaN` / `Infinity` (Python reads it, `JSON.parse` refuses it; S3 and S4
are 534 `resolveNativeMemory` and 409 `nativeMemoryDir` calls, and reach `bantamkit_status`'s host
tier); S5 the fact text of a description holding a lone surrogate (written raw in Python, escaped by
`JSON.stringify`; 383 direct calls, unreachable through the export). `exportToNative` answered as
before on every call; it differs from Node only in the ruled `nativeError` sentence and the ruled
YAML flow scalars.

### G7: the hook dispatch rulings (#316 G7, J95-7)

The owner's rulings of 2026-12-04 that land with the hook dispatch (`hookadapter.ts`), each on both
runtimes, each a compared case now (`--suite hooks`, the `J95-1` hook-process block and row 8):

- Q2 (D3): stdin is collected whole and decoded once. Node moved: it decoded each 64 KiB pipe chunk
  on its own (`raw += chunk`), so a UTF-8 character the pipe cut became U+FFFD pieces (a parse-error
  record 9 bytes over its input, a 108,000-code-point Thai prompt logged as 108,002). Python did not
  move. `stdin/multibyte-split-across-64k-pipe-chunks`,
  `stdin/big-non-ascii-prompt-split-across-64k-pipe-chunks`.
- Q3 (D4, D9): no `hook_event_name` at all (empty stdin, `null`, an array): the `ignored` record
  omits `event`. Python moved (it logged `"event": null`); an explicit `null` is still logged as
  `null` on both. `stdin/empty`, `stdin/top-level-array`, `stdin/event-null`.
- Q4 (D5): a NUL in a PreToolUse[Read] `file_path` is a missing file, nothing logged. Python moved
  (`os.stat` raised ValueError past the arm: an `error` record). `pre-read/nul-in-file-path`.
- Q5 (D6): a non-string `cwd` is absent: every arm reads the process cwd, and the usage event's
  `project` is `''`. Both moved (Python's `str(['/x'])` was a relative path and its usage event named
  `/x`; Node's `String(['/x'])` was `/x` and the store pin then threw). `post-edit/cwd-is-an-array`.
- Q6 (D10): a non-string `tool_name` on PostToolUse logs the usage event with tool `?`, and the arms
  after it run. Node moved (`tool.startsWith` threw: an `error` record, no usage event).
  `usage-event/tool-name-a-number`.
- Q12 (ruled row 8 of `hooks`, retired): the `.shiftwork` scan breaks an mtime tie by code point
  (`cmpCodepoint`). Node moved: `localeCompare` (ICU collation) steered the summariser at
  `checkpoint-apple.json` where Python steered it at `checkpoint-Banana.json`; both answer
  `checkpoint-Banana.json`. `row8: which checkpoint wins a tie — code point on both sides (Q12)` and
  its per-side literal; the divergence-table row is gone.

### G7: the hook dispatch generated (#316 G7, J95-7B)

`hookadapter.ts`'s sync core (`hookInput`, `dispatchHook` and every arm) is compiled in the G1-G7
call (`_generated/hookadapter.py`). Its process steps (stdout, the auto-compact and dream children,
the node-only update probe) are `hookio.ts` adapter rows, and the stdin shells stay hand-written in
both runtimes (`hookshell.ts`; `bantamkit/hookadapter.py`, owner ruling Q2). The shim converts its
snake_case `HookRun` at the crossing, keeps the names tests and modules import (`_log`,
`_ledger_path`, `_write_ledger`, `_js_or`, `_js_str`, the constants, the `secrets.token_hex` and
`via_enabled` seams), and rebinds on the generated module the names a Python shim holds
(`touch.repo` F1, `touch.bashturn` F2-F4, `hooknative` S1-S4, the S2 touch summary line), so the
dispatch reads what the hand-written arms read. Two `hookio.ts` rows keep a runtime's own answer:
`promptChars` (the ruled `promptFingerprint.chars`) and `mirrorRefusal` (H3 below; removed by
J95-F, as every hold and rebind named in this paragraph but the seams).

Held for J95-F, and deleted there (owner ruling of 2026-12-05: H1-H5 "as Node"; the shim kept
v0.40.0's Python answer until J95-F): H1 a payload holding `NaN` / `Infinity` is dispatched (Node:
`parse-error`); H2 a PostToolUse `tool_name` that is a list or an object logs a `TypeError`
`error` after the touch and usage arms; H3 an `OSError` out of the mirror's save propagates (Node:
`mirror-refused`); H4 an emitted object holding a lone surrogate raises `UnicodeEncodeError` (Node
escapes it). H5 needs no hold: the generated `log` writes Node's key order, and the sweep below
found the hand-written order equal to it. On Windows the usage-event prune walk now reads `Dirent`
as Node does (a junctioned `~/.claude/projects/<slug>` is not entered; ruling W1); the hand-written
`is_dir(follow_symlinks=False)` entered it. Windows is unmeasured.

The J95-7B sweep: the 50 hook-process specs of `lib/hooks_j95.mjs` recorded on the hand-written
Python (8102310e) and on this tree answer identically on every spec (exit code, stdout, the
hook-log records with their key order, every file under `~/.bantamkit` and `~/.claude`), and differ
from Node only in the then UNRULED `session-start/after-a-lone-low-surrogate-row` (landed as Node
in J95-F); eleven events
(SessionStart, UserPromptSubmit, two PreToolUse[Read], PostToolUse Edit and a mirrored Write,
PreCompact, Stop, a truncated object, an unknown event, SessionEnd) log records whose keys come in
the same order on the hand-written Python, the generated Python and Node. Red proof: two answers
mutated in `_generated/hookadapter.py` turn 9 `test_hookadapter.py` tests and 7 `--suite hooks`
cases red.

Perf (J95-7B, macOS arm64, CPython 3.12.13, Node v26.13.0; a `--hook` process, best of 7,
the five sides interleaved, ms; before = 8102310e pure and c6e0ecd8 compiled, after = bfc0436d):

| event | before pure | before compiled | after pure | after compiled | Node |
|---|---|---|---|---|---|
| floor (`{}`) | 370.5 | 378.1 | 369.4 | 371.8 | 46.0 |
| SessionStart | 422.8 | 425.2 | 422.0 | 434.0 | 94.6 |
| UserPromptSubmit | 391.6 | 398.2 | 386.5 | 390.7 | 65.5 |
| PreToolUse[Read] | 369.6 | 372.4 | 370.8 | 372.5 | 46.9 |
| PostToolUse[Edit] | 368.5 | 376.8 | 369.6 | 376.1 | 47.6 |
| Stop | 394.9 | 392.1 | 390.5 | 394.4 | 62.1 |

In process (the dispatch alone, best of 3 x 5 runs, ms, before / after): PreToolUse[Read] pure
0.385 / 0.480, compiled 0.389 / 0.462; PostToolUse[Edit] pure 0.472 / 0.502, compiled
0.436 / 0.464; floor pure 0.155 / 0.176; SessionStart, UserPromptSubmit and Stop within 1 ms
either way. The process rows move within the run-to-run spread except compiled SessionStart
(+8.8 ms, one run; not repeated); a `--hook` process imports 117 bantamkit modules on every event
measured, 116 before (the one more is `_generated.hookadapter`).

### G7: the owner rulings of 2026-12-05 landed (#316 G7, J95-F)

The owner ruled every G7 hold "as Node" on 2026-12-05 (`.shiftwork/briefs-job95/RULINGS.md`: F1-F6
and S1-S5 at 08:00, H1-H5 and W1-W3 at 09:10, sameStore / win32 realpath / Q1 realDir / Q10 at
09:20, the lone-low-surrogate SessionStart pin at 09:25). J95-F deleted the hand-written halves
that held Python's answer, so the generated modules answer; every UNRULED pin of those items is an
ordinary compared case with a literal per side, each red on the old Python answer. The Python
answers that moved against v0.40.0 are rows 71-75 of `docs/python-1.0.0-migration.md`. No Node
answer moved.

| Item | Held by (removed) | Python now (as Node) | Cases |
|---|---|---|---|
| lone-low-surrogate row | `compact_line` / `last_session_line` wrappers in `hookadapter.py` | SessionStart injects the touch line (450 bytes, `touchBytes: 104`; was 344 / 0) | `hooks` `J95-1 session-start/after-a-lone-low-surrogate-row` |
| H1 | stdlib-`json`-first parse in `run_hook` | a `NaN` / `Infinity` payload is `parse-error` (was dispatched) | `hooks` `stdin/nan-in-the-payload`, `stdin/infinity-in-the-payload` |
| H2 | the post-dispatch `in MIRROR_TOOLS` | a list / object `tool_name`: usage event only (was a `TypeError` `error` record) | `usage-event/tool-name-a-list`, `-an-object` |
| H3 | the `mirrorRefusal` adapter row (and its TS call) | an `OSError` out of the mirror's save is `mirror-refused` (was `error`) | `mirror/an-oserror-out-of-the-save` |
| H4 | the `hook_write_stdout` rebind | an emitted lone surrogate is escaped (was `UnicodeEncodeError`, nothing written) | the lone-low-surrogate row above |
| H5 | nothing (key order already Node's) | | |
| F1 | `touch.repo` `_unspellable`; the `find_repo` / `rel_path` rebinds | a NUL / unencodable cwd answers the repository above; `relpath` `Src/a\u0000b.ts` | `touch-refs` (3); `hooks` `f1/*` (6 agreeing) |
| F2-F4 | `touch.bashturn` hand-written `changed` / `save_turn` / `load_turn`; their rebinds | `JSON.stringify` compare; integer-like keys first; `NaN` refused | `touch-turn` (5) |
| F5, F6 | `touch.recallfile._hand_written_refusals` | NaN weights; a mis-shaped entry is no edges | `touch-graph` (4) |
| S1-S5 | `hooknative` hand-written resolver, `_real_dir` fallback, fact text; the resolver / `real_dir` / `native_memory_dir` rebinds (hook and tiers) | a dangling link answers the link; a NUL path the path; JS `trim`; `NaN` settings unread; a lone surrogate escaped | `storage-tiers` (6) |
| Q1 realDir | (accepted as it stands) | an absolute directory is not NFC-normalised, on disk or not, on both | `storage-tiers` `realDir/an NFD directory given as NFD stays NFD`, `…/a missing NFD directory stays NFD` |
| W1-W3, win32 realpath | J95-J's `_nt_link` tests | libuv 1.52.1 `src/win/fs.c` exactly (see `tools/ts2py/RULES.md`) | faked results in `test_ts2py_rm_sync_windows.py` (15 red on J95-J's code); an nt-only real-junction test. **Unmeasured on Windows** |

Twelve `[[rebound]]` rows went with the holds (`hook_write_stdout`, `compact_line`,
`last_session_line`, `find_repo`, `rel_path`, `changed`, `save_turn`, `load_turn`,
`resolve_native_memory`, `real_dir`, `native_memory_dir` on `hookadapter.ts`, and
`native_memory_dir` on `storage/tiers.ts`), and the `mirrorRefusal` adapter row; `hookadapter.py`,
`tiers.py`, `hooknative.py` and `_ts2py_adapters.py` were regenerated.

**A NUL in a path (F1, S2).** Every file-system adapter takes its path through `_node_path`, which
raises Node's `ERR_INVALID_ARG_VALUE` TypeError for a NUL before any `os` call (a generated `catch`
takes it as Node's); `fs.existsSync` answers false; the store's `pyfs` calls raise the `OSError`
(errno 0) `asPyOSError` makes (J89-4b). `readFileSync` was the one exception: it refused a NUL with
a ts2py `TypeError` no generated `catch` takes, so the generated dispatch logged `error` for every
hook event at a NUL cwd (its first read is `<cwd-repo>/.mcp.json`), where v0.40.0's Python and
Node answered. J95-F routes it through `_node_path` too. No call can read or write outside what
Node would: a NUL never reaches the OS on either side (CPython's `os` functions refuse it in the
argument conversion, before any system call, as Node's `getValidatedPath` does). `realDir` of a
NUL path falls back to `path.resolve`, which is lexical. **One divergence remains, NEW and pinned
UNRULED** (`hooks` `f1/session-start|user-prompt|stop/cwd-holding-a-nul`): those three arms reach
the store's `pyResolve` (`Path.resolve`), where CPython's `realpath` raises ValueError and Node's
port treats the failed `lstat` as "not a link" and answers the path; the next `pyfs` call then
raises the errno-0 `OSError` the arms catch. Python logs `error`; Node warns (SessionStart),
logs `error` with the OSError text (UserPromptSubmit) or `dream-skip` (Stop). v0.40.0's Python
warned / dream-skipped with the ValueError's text, so the generated dispatch (J95-7B) moved
SessionStart and Stop; an owner question. **Ruled 2026-12-10 (G7-2): stays different** (landed in
J98-1; *G7 as it stands*, below).

**sameStore: not landed (stopped, unsafe).** Node's `path.resolve` compare calls a project store
that is a symlink to the profile store a second store. Measured (J95-F scratch `hp/ss-seed.sh`):
with `<proj>/.bantamkit/memory` a link to `~/.bantamkit/memory` holding one profile fact and a
configured native directory, Node's SessionStart exports the PROFILE fact into the host's
auto-memory directory (`nativeExported: 1`, `prof-fact.md` and an index line), the cross-project
collision this arm's comment says it must not cause (J50-2A); Python (this tree and v0.40.0,
`os.path.realpath`) treats it as one store and writes nothing. The `hook_same_store` row stays
as each runtime had it until the owner rules again. Pinned UNRULED since J95-D
(`hooks` `same-store/project-store-a-link-to-the-profile-store`; *G7 as it stands*, below).
**Ruled again 2026-12-10 (G7-1): Node moves to a realpath compare** (Python's answer), landed in
J98-1: the linked store is one store on both and nothing is exported (*G7 as it stands*).

**W2 and the ruling's wording.** RULINGS.md says a WSL `LX_SYMLINK` "is followed"; libuv 1.52.1's
`fs__readlink_handle` reads `IO_REPARSE_TAG_LX_SYMLINK` ("Real (Linux) symlink") and returns 0, so
Node's `lstat` reports it a link. The adapter follows libuv (as J95-J already answered); reported.

### G7: what the generated modules cost, measured (#316 G7, J95-P)

macOS arm64 (Darwin 27.2), CPython 3.12.13, Node v26.13.0. Four sides, interleaved, one process
per side per round: v0.40.0 (865538b9, the hand-written Python; 0.40.0 shipped no compiled
build, mypyc arrived with G4), G7 pure (fc6d335e), G7 compiled (the compiled gate's build of
fc6d335e, 48 of 48 modules from extensions) and Node (the same tree's `dist`). In process: 7
rounds, each the best of 5 inside one process, the best round kept. A process: best of 9, the
four sides interleaved. The harness and both rounds (before and after the fix below) are J95-P's
scratch notes; each row there was measured again here, not copied from the unit that reported it.

| a `--hook` / `--statusline` process, ms | v0.40.0 | G7 pure | G7 compiled | Node |
|---|---|---|---|---|
| floor (`{}`) | 359.2 | 375.9 | 380.7 | 46.3 |
| SessionStart | 411.8 | 429.3 | 439.9 | 98.8 |
| UserPromptSubmit | 379.3 | 393.7 | 400.8 | 65.7 |
| PreToolUse[Read] | 358.4 | 375.9 | 380.7 | 47.4 |
| PostToolUse[Edit] | 360.0 | 378.5 | 381.8 | 48.9 |
| Stop | 377.4 | 395.9 | 402.9 | 63.4 |
| `--statusline` | 357.2 | 375.8 | 381.7 | 46.0 |

Of the ~17 ms a process gained since v0.40.0, G7's share is small: against the pre-G7 base
(4d7aad6f, pure, same harness) the G7 pure process is +2.5 ms at the floor, +9.3 SessionStart,
+4.5 UserPromptSubmit, +4.9 PreToolUse[Read], +2.2 PostToolUse[Edit], +1.7 Stop, +7.7
`--statusline` (one run of 9; the spread between runs is about 5 ms). A `--hook` process imports
117 bantamkit modules on every event measured (v0.40.0: 66; pre-G7 base: 104). `-X importtime`
puts the 16 modules G7 added at 5.2 ms of import time, 1.0 ms of it `ctypes` (the libc
`realpath` adapter `realpathSync.native` needs, reached on every event); the rest of the gap
since v0.40.0 is G4-G6's generated modules and the server module every `--hook` process imports
whole. The generated dispatch imports `bashturn`, `graph`, `refs`, `replynative`, `summary`,
`log`, `repo`, `context` and `hooknative` at its top, so only an emitter change (lazy imports in
generated code) could keep them out of a hook process; the one hand-written import a hook does
not need is `mcpserver`'s `statusline` (0.1 ms of import), left as it is, inside the noise.

| in process, ms | v0.40.0 | G7 pure | G7 compiled | Node |
|---|---|---|---|---|
| hook PreToolUse[Read] (was 0.452 / 0.423 before J95-P) | 0.349 | 0.399 | 0.354 | 0.330 |
| hook PostToolUse[Edit] (was 0.472 / 0.427) | 0.403 | 0.461 | 0.405 | 0.420 |
| hook SessionStart | 46.25 | 46.16 | 44.36 | 29.40 |
| hook UserPromptSubmit | 12.57 | 13.22 | 12.86 | 11.03 |
| hook Stop | 13.15 | 14.07 | 13.63 | 12.00 |
| statusline parse+summarise+render, 400 records | 0.351 | 1.019 | 0.642 | 0.161 |
| `replynative.status_line` | 0.0215 | 0.0203 | 0.0178 | 0.0128 |
| `TouchLog.tail` | 0.414 | 0.378 | 0.295 | 0.121 |
| `summary.compact_line`, real rows | 3.729 | 2.200 | 0.491 | 0.090 |
| `refs.extract_refs`, 2 KB | 0.091 | 0.340 | 0.235 | 0.028 |
| `refs.fact_refs` | 0.104 | 0.356 | 0.243 | 0.030 |
| `refs.resolve_ref`, 800 files | 0.061 | 0.147 | 0.069 | 0.011 |
| `git_on_path`, in-memory hit | 0.0009 | 0.0039 | 0.0035 | 0.0007 |
| `head_print` | 0.031 | 0.041 | 0.037 | 0.032 |
| `bashturn.changed`, 200 paths (was 0.560 / 0.499) | 0.010 | 0.431 | 0.369 | 0.021 |
| `build_weak`, 4,299 rows | 1.230 | 4.402 | 1.357 | 0.071 |
| `TouchGraph.load` from nothing | 25.16 | 26.82 | 22.93 | 15.92 |
| `Memory.recall` (a query) | 0.567 | 0.651 | 0.499 | 0.333 |
| `Memory.recall_file` (`f7.ts`) | 16.41 | 15.16 | 13.86 | 8.62 |

What a user gets: the compiled column on macOS arm64 and manylinux x86_64 / aarch64 for the
CPython versions the wheels are built for; the pure column everywhere else (Windows, Intel macOS,
musl, any other interpreter). `_ts2py_adapters.py` is interpreted in both builds. Measured on
this Mac only: Linux and Windows are unmeasured.

**Taken back (fc6d335e).** cProfile put PreToolUse[Read]'s +0.115 ms in two helpers: the JSON
quoting of every string the dispatch logs (`_js_json_quote`, a Python loop per character, 22
strings a call) and the adapters' path check (`_checked_path`, a per-character test for a lone
surrogate on every fs call). The quote now goes through `json`'s `encode_basestring` for a text
with no surrogate (the same escapes; fuzzed against the loop over every code point and 300,000
random strings), `_js_json_stringify` holds its `JSONEncoder` (`json.dumps` with arguments built
one per call), and the path check is a strict UTF-8 encode. PreToolUse[Read] compiled went from
1.26x to 1.01x of v0.40.0, pure from 1.34x to 1.14x; `bashturn.changed` lost a quarter.

**Left, for #357** (each diffuse or an emitter change, none small):
- the statusline parse (2.9x pure, 1.8x compiled, +0.4 to +0.7 ms a redraw): per line
  `_js_m_subarray`, `_js_invoke(utf8, "decode")`, `_js_json_parse` and `_js_m_test`; a lowering
  of `TextDecoder.decode` on a known adapter class and of `Buffer.subarray` on a known buffer
  would remove most of it (emitter work with its own pins, about a unit);
- `extract_refs` / `fact_refs` (3.4-3.8x pure, 2.3-2.6x compiled, +0.15 to +0.25 ms a prompt):
  `_js_split_regex`, `_js_m_replace` through `_js_dispatch`, `_js_from_units`; a typed `str`
  lowering of `split` / `replace` (the same family as #355's `_js_get` items);
- `bashturn.changed` (41x pure, 0.43 ms for 200 dirty paths, once a Bash turn): `same` is
  `JSON.stringify` of both entries, as the TS writes it; an emitter rule for a `JSON.stringify`
  equality of plain arrays, or a TS respelling, would close it;
- `build_weak` pure 3.6x (compiled 1.1x; +3 ms once per HEAD, inside a 27 ms load);
  `git_on_path` and `cap_bytes` are microseconds; the hook process floor is the server import, not G7.

### G7 as it stands: the counts, and what is still UNRULED (#316 G7, J95-D)

**The generated modules.** G7 generated twelve: `statusline`, `touch/log`, `touch/context`,
`touch/refs`, `replynative`, `touch/summary`, `touch/repo`, `touch/bashturn`, `touch/graph`,
`touch/recallfile`, `hooknative` and `hookadapter` (the regenerate call under *Generated modules*
names all 47). `touch/index.ts` stays the hand-written `touch/__init__.py` (*G7: the touch graph
rulings*), and the hook's stdin shells and process steps (`hookshell.ts`, `hookio.ts`,
`bantamkit/hookadapter.py`) stay hand-written (owner ruling Q2).

**The compiled build counts.** The mypyc compile set is 48 modules: the 47 generated modules and
`_ts2py_runtime` (`hatch_build.compile_set` run on this tree). With `_ts2py_adapters`, never
compiled, `_generated/` holds 49 modules besides `__init__`, so `build_identity` answers `none (0
compiled, 49 interpreted)` on a checkout (run on this tree) and `mypyc (48 compiled, 1
interpreted)` on the platform wheel (the compiled gate at fc6d335e: `48 of 48 compile-set modules
from extensions`). That build holds 49 extension files: one per compiled module and mypyc's group
library (counted in J95-P's compiled-gate tree at fc6d335e).

**Emitter rules.** G7 added four, `RULES.md` G7-1 to G7-4, each once, each with its test:
`tools/ts2py/tests/g7_1.rs` (G7-1), `g7_2.rs` (G7-2 and the G7-3 check), `g7_4.rs` (G7-4).

**Ruled on 2026-12-10 (owner, rulings G7-1 to G7-4; landed in J98-1).** These are the owner's
ruling names in `.shiftwork/briefs-job98/RULINGS.md`, not the emitter rules `RULES.md` G7-1 to G7-4
above. The four UNRULED pins (two matters: `sameStore` and the NUL cwd) and the five unruled moves
below were with the owner until then. How the ruling's names map onto the cases:
G7-1 is the `same-store/…` pin; G7-2 is the three `f1/<event>/cwd-holding-a-nul` pins; G7-3 is the
unruled move C; G7-4 is the four unruled moves D. No case in `lib/hooks_j95.mjs` or
`lib/g7_j95b.mjs` carries `ruling: UNRULED` any more.

| Case (`hooks`, `J95-1 …`) | Ruling | Python | Node | v0.40.0 | Now enforced by |
|---|---|---|---|---|---|
| `same-store/project-store-a-link-to-the-profile-store` (`sameStore`; the `hook_same_store` adapter row) | G7-1: Node moves to a realpath compare | one store (`os.path.realpath` of both): nothing exported, the native directory keeps only `MEMORY.md`; did not move | one store (`nativeRealpath` of both, `hookio.ts`): MOVED, was two stores (`path.resolve` of both) and SessionStart exported the profile fact (`nativeExported: 1`, `prof-fact.md` and an index line) | Python as now; Node exported (measured by J98-1 on the v0.40.0 source of both) | an agreeing spec with one literal (`the two runtimes agree`, `the reference`, `the port`); `test_hookadapter.py` `test_a_project_store_linked_to_the_profile_store_is_one_store`, `test_same_store_adapter_compares_realpaths`; npm CHANGELOG entry 19 |
| `f1/session-start/cwd-holding-a-nul` | G7-2: stays different | warns twice (`lstat: embedded null character in path`, then `queries: …`) and injects (344 bytes) | warns twice (`[Errno 0] ERR_INVALID_ARG_VALUE: The argument 'path' must be …`, then `queries: …`) and injects (344 bytes) | as Python now | a `ruled` spec: the ruling case (`RULED DIFFERENT`, STALE if the sides agree), `everything but the ruled text agrees` (each `warn` after its `queries: ` prefix and each `error` masked), and the literal per side |
| `f1/user-prompt/cwd-holding-a-nul` | G7-2 | `error` (`ValueError: lstat: …`) | `error` (`OSError: [Errno 0] ERR_INVALID_ARG_VALUE: …`) | as Python now | as above (the class is part of the ruled text) |
| `f1/stop/cwd-holding-a-nul` | G7-2 | `dream-skip`, `unresolved-store`, the ValueError text | `dream-skip`, `unresolved-store`, the OSError text | as Python now | as above |

A payload whose `cwd` holds a NUL is the only way to reach the G7-2 rows (no host sends one); the
sentence is log-only and never reaches stdout. At a NUL cwd no Python answer differs from v0.40.0:
J95-7B had moved SessionStart and Stop to `error` (the generated catch took JS errors and `OSError`
only), and J95-X restored them (the `py_resolve` adapter raises CPython's `RuntimeError` /
`ValueError` as a subclass that is also a JS Error, `_PyResolveRuntimeError` /
`_PyResolveValueError`, which the generated catch holds as v0.40.0's `except Exception` did; a
traceback still names `RuntimeError` / `ValueError`).

G7-1 on Windows is unmeasured: Node's `nativeRealpath` is `realDir` there (as for the mirror
check), Python's `os.path.realpath` is `ntpath`'s. The J98-1 sweep (`sameStore` over 558 pairs,
31 x 18, of 27 distinct paths built from a profile store, links to it, a link chain, a relative link, a link to a parent,
`..` after a link, a dangling link, a loop, a self-link, a case and an NFD variant, a NUL, lone high
and low surrogates, `''`, `.`, `/`, `//`; macOS arm64, Node v26.13.0, CPython 3.12.13): Node's
answer moved on 49 pairs, each `false` to `true` and each now equal to Python's; Node and Python now
answer alike on 493 pairs; the other 65 hold a NUL, where Python's `realpath` raises ValueError and
Node's port answers (as before: no NUL pair moved on Node). Through the hook a NUL never reaches
`sameStore` on Python (the store's `pyResolve` raises first) and reaches it on Node with the same
answer as before, so the G7-2 literals did not move.

**G7-2 superseded, EQUAL SINCE J103-A2 (2026-12-11, owner's 1.0.0 definition).** Node's `pyResolve`
(`memory/pyfs.ts`) now raises CPython's `ValueError` for a path holding a NUL
(`PyEmbeddedNulError`, name `ValueError`): `lstat: embedded null character in path` from the
`_joinrealpath` walk, or `stat: …` when a symlink loop stops the walk before the NUL's component,
as 3.12's `Path.resolve()` does; `pyResolveTarget` lets it out, as `_real_target`'s
`except (OSError, RuntimeError)` does. `pyRealpath` (`os.path.realpath` callers) keeps its answer.
So the three NUL-cwd runs are one answer: SessionStart warns `lstat: embedded null character in
path` twice, UserPromptSubmit logs `ValueError: lstat: …`, Stop dream-skips with the same text, on
both (Node moved; CHANGELOG npm 63). The three specs are `agree` specs pinned once; `RULED_G7_2` and
`ruledMask` are gone. P7 (J102-A): the masked comparison failed under a long TMPDIR because Node's
`Received '…'` cut the path at 128 UTF-16 units; with no masked comparison left, the three specs pass
under a 172-character TMPDIR (J103-A2, measured; they fail on 9f6d2e04 under the same TMPDIR).
`loadGrants` over a grants config naming a store with a NUL (`extra_stores: [g\0]`) is not this
row's: job B (J103-B2, CHANGELOG npm 75) refuses it on both runtimes as `extra_stores must be a list
of paths` before `pyResolve` is reached, and its `--suite recall-strings` row is the one kept at the
merge (J103-AX, J103-AR M4; J103-A2's re-pin of that row to Node's `ValueError` is dropped).

**Ruled "Node" on 2026-12-10 (G7-3, G7-4): the answers that moved to Node's in G7 (J95-X, from
J95-R's findings C and D).** No ruling covered these when they moved: J95-R found them, J95-X found
the commit that moved each and held each with an agreeing case and a literal (`lib/g7_j95b.mjs`).
The owner ruled them "Node", which is the answer both runtimes already give, so no code moved in
J98-1: each case is renamed from `(J95-X, unruled move)` to `(G7-3, ruled Node)` / `(G7-4, ruled
Node)`, pins the ruled answer on both, and the Python answers that moved against v0.40.0 are
migration rows 80 and 81 (and direct tests in `test_touch_summary.py`). The v0.40.0 column was
measured again by J98-1 (the v0.40.0 source, `git archive v0.40.0`, on this `.venv`'s CPython
3.12.13).

| Call | v0.40.0 Python | Python and Node now | Moved by | Ruling | Reached by a tool |
|---|---|---|---|---|---|
| C: `touch.repo.relpath(find_repo(top), top + "/dangle")`, `dangle` a dangling symlink in the repository | the path of the link's TARGET when that lies in the repository (`nowhere` for a link to `<top>/nowhere`; `Src/missing.ts` for a relative link to it), else None (a target outside; and J95-X's None, measured with the repository under macOS's `/var`, a link to `/private/var`, so every realpath fell outside `top`) | `'dangle'`, the link's own path, whatever its target | J95-4, 43b46fa6 | G7-3: Node | yes: a PostToolUse Edit / Write of such a path writes the touch row `dangle` (v0.40.0: `nowhere`; measured by J98-1 on both); `touch-refs` `J95-1B relPath/a dangling symlink in the repository (G7-3, ruled Node)` |
| D: `touch.context.window([seq 2**60, seq 2**60 - 1], 2**60)` | `['Src/a.ts', 'b']` | `[]` (2**60 - 1 is 2**60 as a double) | J95-3, c1194768 | G7-4: Node | no: direct calls only (Python ints past 2**53); `touch-summary` `J95-1B window/seq 2**60 and 2**60 - 1 (G7-4, ruled Node)` |
| D: `touch.summary.age_text(nan)` | `'just now'` | `'NaN d ago'` | J95-1C, 4c151db2 | G7-4: Node | no: its one caller, `lastSessionLine`, dates only stamped rows and refuses a `now` that is not a stamp (Q10), so the age is finite; `touch-summary` `J95-1B ageText/NaN seconds (G7-4, ruled Node)` |
| D: `touch.summary.age_text(inf)` | `ValueError: cannot convert float NaN to integer` | `'Infinity d ago'` | J95-1C, 4c151db2 | G7-4: Node | no (as above); `… ageText/Infinity seconds (G7-4, ruled Node)` |
| D: `touch.summary.cap_bytes('abc', nan)` | `TypeError: slice indices must be integers or None or have an __index__ method` | `''` | J95-1C, 4c151db2 | G7-4: Node | no: every caller passes a named constant cap (`SUMMARY_MAX`, `SUMMARY_SUBJECT_MAX`, `CHECKPOINT_LINE_MAX`, …); `… capBytes/a NaN cap (G7-4, ruled Node)` |

**J95-X (J95-R's findings A, B and E).** A: at a cwd holding a lone surrogate every hook event logged
a ts2py refusal as `error` on Python: `read_file_sync` still sent such a path to a path check that
refused it (J95-F had fixed only its NUL branch), and the generated dispatch reads `<cwd>/.mcp.json`
on every event. It now opens the path as every other fs adapter does (`_node_path`), and the check
is gone. Behind it, for an unencodable U+D800, CPython's own encode raised `UnicodeEncodeError`
out of `py_resolve` (now `_posix_resolve_node`: 3.12's walk with each `lstat` / `readlink` handed the
name as Node's fs writes it and the caller's characters kept, as `pyResolve` answers), `sameStore`'s
`realpath` and the dream and retention children's argv (each now `_os_text`, as Node's spawn writes
an argv string). Pinned by the twelve `hooks` `f1/<event>/cwd-holding-a-lone-{high,low}-surrogate`
specs (red on 019592f6's adapters, all twelve) and three tests in `test_hookadapter.py`; migration
row 72 says what moved against v0.40.0. B: the three `hooks` `b/<event>/cwd-in-a-symlink-loop`
specs (SessionStart and Stop red on 019592f6; UserPromptSubmit pins the error line). E: G7-1 now
covers a class constructor (`RULES.md`); a WSL symlink's `lstat` size is its target's byte length
and the kernel32 calls are declared (both unmeasured on Windows; faked in
`test_ts2py_rm_sync_windows.py`).

**Everything G7 pinned is ruled and landed**, and no case in the suites still carries a
`ruling: UNRULED` for it (`lib/g7_j95b.pins.json`: 108 pins at J95-D, every one a single `pin` both sides
pass; 113 since J95-X, the five G7-3 / G7-4 pins among them; `lib/hooks_j95.mjs`: 77 agreeing specs
(the G7-1 one since J98-1) and the 3 ruled-different G7-2 specs, J95-X's 15 among them):

| Item | Ruled | Landed by | Recorded in |
|---|---|---|---|
| Q1-Q16 (J95-1, J95-1B divergences) | 2026-12-04 | J95-1C, J95-4, J95-5, J95-6, J95-7 | the G7 sections above; rows 66-70 |
| Q17-Q19 (touch log) | 2026-12-04 17:52 | J95-3 | *G7: the touch log rulings*; row 65 |
| the three status line answers | accepted 2026-12-04 | J95-2 | *G7: the status line answers accepted*; row 76 |
| F1-F6, S1-S5 | 2026-12-05 08:00 | J95-F | *G7: the owner rulings of 2026-12-05 landed*; rows 72-74 |
| H1-H5, W1-W3 | 2026-12-05 09:10 | J95-F (W2 follows libuv; see there) | the same; rows 71, 75, 77, 78 |
| win32 realpath, Q1 realDir, Q10 wording | 2026-12-05 09:20 | J95-F (Q10: no work, row 66 stands) | the same; row 75 |
| `session-start/after-a-lone-low-surrogate-row` | 2026-12-05 09:25 | J95-F | the same; row 71 |
| J95-J (a junction is a link to `lstatSync`, `Dirent`, `rmSync`) | 2026-12-04 (fix before 1.0.0) | J95-J | *Generated modules*, beside Finding 12; row 77 |
| `memory_recall({file})` over a mis-shaped cache file (J95-5) | 2026-12-05 (F6) | J95-5 (the tool path), J95-F (direct calls) | *G7: the touch graph rulings*; row 68 |
| G7-1 `sameStore`, G7-2 the NUL cwd, G7-3 `relPath` of a dangling link, G7-4 the four direct-call moves | 2026-12-10 | J98-1 (G7-1 moved Node; G7-2 ruled different; G7-3, G7-4 no code) | this section; rows 80, 81; npm entry 19 |

J95-P added no pin. J95-7B's holds were all J95-F's.

### G8 as it stands (#316 G8)

**J96-2: `htmlentities` and `charsets` generated.** `runtime-ts/src/htmlentities.ts` and
`runtime-ts/src/charsets.ts` are compiled in the G1-G8 call (the regenerate commands under
*Generated modules*) to `_generated/htmlentities.py` and `_generated/charsets.py`: data only, no
emitter rule, runtime helper or adapter row new (`tools/ts2py/RULES.md`, *J96-2*). Two refusals were
closed by respelling the TypeScript with Node's value unchanged (every export serialised in JS order
before and after, equal): `CODEC_ALIASES` is written by `runtime-ts/scripts/charsets-table.py` as
`Object.fromEntries` of sorted pairs (36 names such as `"1252"` are integer-like keys, refused in a
literal), and `HTML5_ENTITIES` is built by a named function instead of an arrow called in place.

What "generated" means here, measured: the modules exist, are fresh-gated (`test_ts2py_fresh`,
`--suite ts2py`) and are held to Node entry for entry in JS order by seven `generated (J96-2)` cases
in `--suite charsets` (Node's tables are held to CPython there already, every byte of every table);
the entity map is held to `html.entities.html5` (2,231 entries, the same table on CPython 3.11-3.14).
No Python caller reads them yet, and no Python answer moves:

- Decoding stays on CPython's C codecs (`stdlib312.codec_decode`). A Python loop over the
  generated `SINGLE_BYTE_TABLES` (the shape of `docread.ts`'s single-byte decode) took 16.2 /
  26.0 / 25.7 ms for 1 MiB of cp1252 / koi8_r / tis_620 against CPython's 0.284 / 0.283 / 0.282 ms
  (best of 7, `.venv` CPython 3.12.13): 57-92x. The `docread` units should keep the C codec behind
  an adapter row; every table is already proven equal to it.
- `bantamkit/_codecs312.py` keeps its literal of the registry, held equal to the generated
  `CODEC_MODULES` / `CODEC_ALIASES` by `--suite charsets`. Reading it from the generated module was
  measured first: the first `codec_module` call of a process went 0.114 -> 0.292 ms (pure) and
  0.113 -> 0.586 ms (compiled), and the reader's small MHTML row 1.436 -> 1.628 / 1.353 -> 1.746 ms;
  per call it was unchanged (1.04-1.05 us). A module with the registry alone imported in 0.19-0.21
  ms, so a split does not close it. When `docread` is generated it imports `charsets` anyway.
- `docread.py`'s HTML text still unescapes through `html.unescape` (`html.entities.html5`).

The sweep: `stdlib312.codec_module` and `codec_decode` (18 byte strings, `errors="replace"`) over
2,842 labels (every alias, module and their case, separator and space variants, the 3.13/3.14-only
aliases and odd names) answered identically on the branch base and with `_codecs312` drawn from the
generated module, on CPython 3.11, 3.12, 3.13 and 3.14. Against Node's `pyCodecModule` the same
20 labels differ before and after (`mbcs`, `oem` and their aliases resolve to nothing off Windows on
Python, to the module on Node; the reader's answers for them agree in the J96-1 sweep).

**The compiled build counts.** The compile set is 50 modules (the 49 generated modules and
`_ts2py_runtime`); `build_identity` answers `none (0 compiled, 51 interpreted)` on a checkout and
`mypyc (50 compiled, 1 interpreted)` on the platform wheel (the compiled gate at 5347c655: `50 of 50
compile-set modules from extensions`), which holds 51 extension files (50 and the group library).

**J96-3: `repomap` generated.** `runtime-ts/src/repomap.ts` is compiled in the G1-G8 call to
`_generated/repomap.py`, and `bantamkit/repomap.py` is a shim that keeps its public names (the
frozen dataclasses, the converters, `_by_code_point`; 36 public module names at f32caa4a, counted
with `vars()`, 30 of them in `__all__`; J96-X restored the 36th, `field`). The TypeScript was respelled where ts2py
refused (`charAt`, `new Array(n).fill(0)`, three data fields named like methods) and where the
compiled code ran slower than the hand-written module (`NAME_RUN` for the reference scan, one strip
per file, two line prefilters, `String()` around the replaced text); `tools/ts2py/RULES.md`,
*J96-3*. One `[[rebound]]` row is new; no emitter rule, helper or adapter row.

The sweep: 17,700 seeded calls (seed 960305: `language_of`, `strip_noncode`, `scan_definitions`,
`reference_names`, `walk_sources`, `build_graph`, `select_definitions`, `pagerank`, `repo_map` over
generated trees) answered identically by the v0.40.0 module, the generated module and Node; between
the two Pythons also with ints and floats kept apart (the shim answers `float` where a JS number is
held as a Python int). 127 edge calls on the two Pythons alone (wrong types, `None`, NUL, links,
`..`, astral text) answer the same values (one set's repr order differs).

Where the hand-written Python and Node already answered differently at v0.40.0, the shim keeps
Python's answer and nobody has ruled (until the owner ruled all 13 on 2026-12-10, landed by J98-3
below): 13 `UNRULED DIVERGENCE (J96-3)` cases in `--suite repomap`
(`tools/conformance/lib/repomap_j96.mjs`, one literal per side in `repomap_j96.pins.json`, the Python
pins equal to the v0.40.0 module's answers), beside 10 agreeing calls:
- the join: a root or a `files` entry holding `link/..`, and an absolute `files` entry. Node's
  `path.join` normalises lexically; Python joins with `Path` (`_generated.path_join` rebound, a
  `[[rebound]]` row so the compiled module reads it). **Ruled "Python" (OS path semantics) by the
  owner on 2026-12-10 and landed by J98-3 (below): `repomap.ts` joins with `pyJoin`, the rebound and
  its row are gone.**
- a NUL in the root or a `files` entry: CPython raises `ValueError`; Node catches the throw (an empty
  walk, an unreadable file). **Ruled "Node" by the owner on 2026-12-10 and landed by J98-3 (below):
  the shim's NUL checks in `repo_map` are gone.**
- `None` for `budget`, `damping`, `iterations` or `per_file`, `iterations=2.5`, `per_file=1.5`:
  Python raises the TypeError it computed into (or echoes `None` on an empty tree); `??` and JS
  arithmetic take them on Node. **`None` ruled "Node" by the owner on 2026-12-10 and landed by J98-3 (below):
  `None` is the default on both. `iterations=2.5`, `per_file=1.5` ruled "both refuse, one sentence"
  and landed by J98-3 (below).**

Timings, interleaved, best of 7, ms, a copy of this repository (2,327 files, 870 ranked) and
`runtime-py/src/bantamkit` (CPython 3.12.13, Node v26.13.0; the compiled build of 96890fca):

| input | v0.40.0 Python | generated, pure | generated, compiled | Node | Node before (c917cbf9) |
|---|---|---|---|---|---|
| repository copy | 1904.8 | 1851.6 | 1038.8 | 387.3 | 420.1 |
| `bantamkit` package | 367.4 | 340.5 | 188.0 | 65.2 | 70.0 |

One stage is slower and the whole is not: the rank (`pagerank`) takes 372 ms pure against 27 ms
hand-written on the repository copy, because every edge of every round goes through `_js_mul`,
`_js_div`, `_js_add` and `_js_rows` (the vector is indexed through a `Map` lookup, so the counted-loop
proof does not apply), while the scan takes 1,219 ms against 1,666 ms (single pass, `NAME_RUN`).

**The compiled build counts.** The compile set is 51 modules (50 generated and `_ts2py_runtime`);
`build_identity` answers `none (0 compiled, 52 interpreted)` on a checkout and `mypyc (51 compiled, 1
interpreted)` on the platform wheel (the compiled gate at 96890fca: `51 of 51 compile-set modules from
extensions`).

**J96-4: `docread` generated, its parsers kept behind seams.** `runtime-ts/src/docread.ts` and
`runtime-ts/src/docerror.ts` (`DocumentReadError`, a module of its own so the seams raise it without
a cycle) are compiled in the G1-G8 call to `_generated/docread.py` and `_generated/docerror.py`.
Everything the reader decides is generated: what a file IS (`sniff`), the xlsx / docx / html /
mhtml / text rows and their omissions, `extract`, `page` and its byte cut, every ceiling and every
refusal sentence. What it parses with is not: `runtime-ts/src/docseams.ts` (not compiled) holds
the primitives, moved verbatim out of `docread.ts`, and each one the generated module reaches is an
`[[adapter]]` row (39) whose Python half is the hand-written reader's own primitive. No owner ruling
on J96-1's divergences was needed, because no Python answer moves; `tools/ts2py/RULES.md`, *J96-4*,
has the rows, the respellings and why no emitter rule is new.

`bantamkit/docread.py` is the shim: the frozen `Document` / `Part` / `Omission` / `Page` /
`Container`, its 63 public names (the four stdlib module names included), the ceilings callers and
tests set (`TEXT_MAX_BYTES`, `XLSX_MAX_TEXT_BYTES`, `ZIP_MEMBER_MAX_BYTES`, `_HEAD_BYTES`, `TEXTUTIL`;
handed to the generated module before each call and held equal to its literals at import),
`html_rows` and its bounded `unescape` (`HTML_UNESCAPE_BOUNDED`, the `HTMLParser` rebinding),
`_decoded_payload`, and the Python-only arms: `extract_pdf` over `pdfread.py` and
`extract_textutil`, which the generated `extract` reaches through the `readPythonOnly` seam (Node
answers `null` there and keeps refusing pdf, doc and rtf). Two Python answers the generated code
cannot give are kept in the shim: a `part` key that is neither a `str` nor an `int` within 2**53
(`True`, `1.0`, `None`, `2**64`) and a `page` argument that is not such an `int` (`"last"`, `1.5`,
`True`) take the hand-written rule, so they answer and raise as v0.40.0 did.

The seams, each a place where an "as Node" ruling becomes a small follow-up (swap the row's Python
half for the generated port of the TypeScript beside it, or drop the row and compile the function):

| seam (`docseams.ts`) | Python half | divergences it holds (J96-1) |
|---|---|---|
| `ZipReader` (open / from / namelist / infolist / has / declaredSize / read), `isDamagedMember`, `isUnreadableOptional`, `crc32` | `zipfile.ZipFile`, `zlib` | DZ1-DZ3 (ruled 2026-12-10 and landed, J98-2 below) |
| `parseXml`, `XmlElement` | `ET.fromstring` (expat) | DX1-DX7 (ruled 2026-12-10; DX1-DX4, DX7, DX6 and DX5's Shift_JIS / UTF-7 landed in J98-2, DX5's EUC-JP / GBK / Big5 in J103-A4, their table residue job E's: J98-2 below) |
| `htmlRows`, `unescape` | `HTMLParser` with the capped `unescape` | DH1 (ruled 2026-12-10 and landed, J98-2 below) |
| `mimeLeaves`, `decodeBody`, `decodeCharset`, `pyCodecModule`, `pyNormalizeEncoding` | `email` (default policy), `stdlib312.codec_decode` | DC1-DC6 (ruled 2026-12-10 and landed, J98-2 below) |
| `decodeQuotedPrintable`, `a2bUu`, `decodeUu` | `binascii`, `email.message._decode_uu` | none found |
| `normJoin`, `relsMemberOf`, `posixDirname` | `posixpath` | DZ4; NEW: `relsMemberOf` of a member named with `.` / `..` segments (below); both ruled 2026-12-10 and landed (J98-2 below) |
| `utf8Scan`, `decodeUtf8`, `utf8Length`, `utf8Cut`, `bytesRepr`, `pySplit`, `pySplitlines`, `pyInt`, `htmlHead` | the CPython call the hand-written reader made | none (`pyInt` past 2**53 differed, unobservably, until J103-A4: a BigInt on Node since) |
| `statPath`, `readPrefix`, `fileSize`, `isOsError`, `errorMessage`, `readPythonOnly` | `pathlib` / `os` through `stdlib312`, `str(exc)`, the pdf and textutil arms | — (`readPythonOnly` is roadmap decision 1, not a divergence) |

`runtime-py/tests/test_docread_seams.py` asks each seam's two halves the same 632 questions (every
byte through `bytesRepr`, UTF-8 scans final and not, cuts at every byte, whitespace classes,
integer strings, labels, charsets, XML, HTML, MIME, paths, zip calls) and holds the answers equal; red
under a one-bit change to a Python half. Four answers differ and are pinned there, UNRULED: `pyInt`
past 2**53 (a float on Node; every use is a lookup both sides miss), DZ4's trailing `/`, and a NEW
one: Node's `posix.join` normalises the `.rels` path of a member whose name carries `.` or `..`
segments (`xl/./worksheets/sheet1.xml` -> `xl/worksheets/_rels/sheet1.xml.rels`) and `posixpath.join`
does not. It is reachable only through a crafted package (a `/`-rooted sheet Target is used as
written, so a member literally named that way has its drawing rels looked up at two different
paths); it predates this unit (`docread.ts` at 9831c24e joins the same way); J96-P pins it in
`--suite docread` (below). Ruled "Node" by the owner on 2026-12-10 and landed by J98-2 (below).

The sweep (three-way, scripts in the unit's scratch): J96-1's corpus (406 real files, 658 mutated, 77
XML, 228 HTML, 321 text, 104 charset-label MIME files, 11 MIME header files, the astral page file)
and the 13 files of `runtime-py/tests/data/docread`, 1,818 files: `sniff`, `extract` (the whole
document) and 23 `page` calls each (string, negative, bool, float, huge and missing part keys;
offsets, limits and byte ceilings including non-ints), 30,063 calls. The branch base (9831c24e) and
the shim over the generated module answer all of them identically, exception class names and
messages included; so does v0.40.0's module, except one file that the branch base already reads
and v0.40.0 refused (`l010.mht`, a `charset="UTF-8\0"` label: v0.40.0 raised `ValueError: embedded
null character` out of `extract`; since #344's `stdlib312.codec_decode` the label falls back to
UTF-8; not a J96-4 change, and not yet in the CHANGELOG). 137 edge calls (missing, unreadable,
looping, directory, NUL, `Path`, `bytes`, `int`, `None` paths; odd keys and page arguments) answer
identically on v0.40.0 and here. Against Node (20,241 comparable calls): 19,696 agree, 268 are
pdf / doc / rtf (ruled: Node refuses), 277 differ, all on the 64 files J96-1 found (4 mutated
zips, DZ1-DZ4; 14 XML, DX1-DX7; 27 text and 12 label files, DC1-DC5; 6 MIME header files, DC6; the
ruled `rfc2231-charset.eml`) or a page of one of them, and the branch base differs from Node on the
same calls.

Timings, interleaved, best of 7, ms (J96-1's bench scripts and inputs; CPython 3.12.13, Node
v26.13.0; before = the branch base 9831c24e, its compiled build from the J96-3 gate; after =
3ff9f953, its compiled build from this unit's gate):

| input | pure before | pure after | compiled before | compiled after | Node before | Node after |
|---|---|---|---|---|---|---|
| xlsx small | 0.861 | 1.179 | 0.834 | 1.005 | 4.46 | 4.42 |
| xlsx large | 447.5 | 1570.7 | 447.7 | 1014.8 | 783.8 | 760.2 |
| docx small | 0.374 | 0.414 | 0.386 | 0.409 | 0.556 | 0.554 |
| docx large | 1.789 | 4.151 | 1.836 | 3.344 | 3.834 | 3.845 |
| text small | 0.265 | 0.808 | 0.274 | 0.486 | 2.381 | 2.472 |
| text large | 48.5 | 67.5 | 49.0 | 63.3 | 43.5 | 43.4 |
| html small | 1.066 | 1.141 | 1.044 | 1.096 | 1.457 | 1.474 |
| html large | 315.8 | 323.0 | 308.2 | 320.9 | 72.0 | 72.4 |
| mhtml small | 1.428 | 1.487 | 1.411 | 1.488 | 1.404 | 1.392 |
| mhtml large | 129.9 | 134.1 | 130.8 | 133.6 | 64.1 | 64.3 |
| pdf small | 1.029 | 1.056 | 1.046 | 1.108 | refused | refused |
| pdf large | 2384.9 | 2386.7 | 2369.9 | 2381.2 | refused | refused |

Charset decode (1 MiB, `stdlib312.codec_decode`, the call the `decodeCharset` / `decodeBody` rows
make) is unchanged by construction: cp1252 0.482 / 0.495 / 0.479 / 0.501 ms (pure before / after,
compiled before / after), shift_jis 1.411 / 1.336 / 1.461 / 1.461, gbk 1.410 / 1.178 / 1.222 /
1.237, utf_8 0.370 / 0.367 / 0.404 / 0.372; every one of the twelve labels within noise.

**NOT closed, reported:** the workbook path. `xlsx-large` (300,000 cells) is 3.5x the hand-written
reader pure and 2.3x compiled (Node: 760 ms, so the pure build is now slower than Node there and
the compiled one 1.3x faster), `docx-large` 2.3x / 1.8x, `text-large` 1.39x / 1.29x,
and `text-small` 0.27 -> 0.81 / 0.49 ms (the generated module's per-call work, not the file).
The cost is the generated per-cell work: each cell is three to five calls through `_js_dispatch` /
`_js_invoke` on an adapter `XmlElement` (a `get` that `Map.get` shares its name with), a
`_js_m_exec` for its reference and the runtime's Map. Three respellings took `xlsx-large` from
1,953 to 1,571 ms pure (one pass for `clean`, a column-fold memo, `t` read once). What would close
it is either a seam one level up (the sheet's cells handed over as plain rows by the Python half)
or emitter work on method calls of an imported class; neither is a respelling, so it waits for the
owner. html, mhtml and pdf are within 2-5% (their time is in `HTMLParser`, `email` and `pdfread`).

**The compiled build counts.** The compile set is 53 modules (52 generated and `_ts2py_runtime`);
`build_identity` answers `none (0 compiled, 54 interpreted)` on a checkout and `mypyc (53 compiled, 1
interpreted)` on the platform wheel (the compiled gate at 3ff9f953: `53 of 53 compile-set modules from
extensions`).

**J96-P: the generated reader's speed, its zips closed, one more difference pinned.** Profiled
first (cProfile and per-stage timers over J96-1's bench inputs): on `xlsx-large` the generated cell
loop alone (1,650,012 `_js_dispatch` calls, 300,000 `_js_m_exec`, 780,005 `DocXmlElement`
wrappers) cost more than the whole hand-written loop (about 0.8 us a cell), so no respelling or
emitter rule could reach parity there; `text-large` spent its extra time in a second UTF-8 decode,
`_js_m_split`'s surrogate check and a 4 ms hash of the whole text in `_js_code_units`;
`text-small` in a per-code-point `isBinaryControl` loop; `docx-large` in the paragraph walk.

What changed (`tools/ts2py/RULES.md`, *J96-P*):
- runtime, one fast path (G8-1): `_js_code_units` no longer looks a text longer than
  `_JS_UNITS_LONGEST` up in a cache it is never stored in. Every other generated module
  regenerates byte for byte.
- respellings of `docread.ts`, Node's answers unchanged: `textKind` tests `BINARY_CONTROL` once;
  `decodeHead` / `extractText` decode once (`utf8Prefix`).
- coarser seams (option c), five new adapter rows and one method added to an existing row (J96-X
  counted them in `tools/ts2py-bantamkit/ts2py.toml`: 235 `[[adapter]]` rows before J96-P, 240
  after; the `docseams.ts` rows 39 -> 44): `sheetTally` (one worksheet's cells: the `sheetRows`
  loop, `cellText` and a `pyIndex` copy), `sharedStringTexts`, `paragraphRows`, `textRows`,
  `utf8Prefix`, and the method `close` on the existing `ZipReader` row. That moves 129 lines of TypeScript logic out of the
  compiled `docread.ts` into `docseams.ts` (verbatim; 110 for the cells, 14 paragraphs, 5 text
  lines) and adds 150 lines to `adapters.py`, the hand-written reader's own loops. The seams they
  touch: `XmlElement` / `parseXml` (DX1-DX7: the Python half walks the same `ET.Element`),
  `pyInt` / `pyIndex` (Python's `int()` on both readers as before), `utf8Length` (DC3 unchanged)
  and `columnIndex`, which the Python half now spells itself (`_doc_column`, the hand-written
  `_column`), held equal by the probe.
- the zips are closed. The hand-written reader opened each zip in a `with` block (`_zip_kind`,
  `extract_xlsx`, `extract_docx`); the generated one left `ZipFile` to reference counting. `zipKind`,
  `sniff`, `extract`, `extractXlsx` and `extractDocx` now close the `ZipReader` they opened
  (`try` / `finally`; a no-op on Node, whose reader holds a `Buffer`).

`test_docread_seams.py` asks 785 questions now (98 worksheet tallies: every cell kind, reference
shape, style and shared index, budgets that run out, five cells that raise), red under a one-off
column in the Python half; and checks that every `ZipReader` opened by `extract` / `sniff` /
`extract_xlsx` / `extract_docx` over 11 files (read, refused, raising) is closed, red with `close` a
no-op, and that the same reads raise no `ResourceWarning` under `-W error -X dev`.

The sweep (J96-4's harness and corpus: 1,818 files, 30,063 calls, the 104 label files and 137 edge
calls) writes byte-identical answer files before and after this unit for the generated Python,
for Node, and equal to the branch base's (9831c24e): no answer moved.

UNRULED, pinned (J96-P): the `.rels` path of a member whose name carries `.` segments. Two packages
whose sheet member is literally `xl/./worksheets/sheet1.xml` (a `/`-rooted Target, used as
written), the drawing relationships at the normalised path in one and as written in the other: the
port (`posix.join`) counts the sheet's image on the part in the first, the reference
(`posixpath.join`) in the second. `--suite docread`: `ruling: j96p-rels-of-dot-segment-member-*.xlsx`
(`UNRULED DIVERGENCE (J96-P)`, required to differ) and a literal per side in
`lib/reader_j96.pins.json` (red when the two are swapped). Not ruled; neither side is right about
both. **Ruled "Node" by the owner on 2026-12-10 and landed by J98-2: both files are agreeing ruled
cases now, one literal each (J98-2 section).**

Recorded: a MIME `charset` label holding a NUL (J96-1's `l010.mht`). v0.40.0 raised `ValueError:
embedded null character` out of `extract`; since #344 (J90-P8F, `stdlib312.codec_decode`) the label
falls back to UTF-8, as Node reads it. Measured on the v0.40.0 worktree and this tree (CPython
3.12.13): a 1.0.0 move no row covered, so it is migration row 79 and CHANGELOG entry 79, pinned by
the agreeing fixture `j96p-mime-charset-holds-a-nul.mht`.

Timings, interleaved, best of 7, ms (J96-1's bench scripts and inputs; CPython 3.12.13, Node
v26.13.0; before = the hand-written reader at 9831c24e and its compiled build from the J96-3 gate;
J96-4 = that unit's table above; after = f2ecf31f and its compiled build from this unit's gate):

| input | pure before | pure J96-4 | pure after | compiled before | compiled J96-4 | compiled after | Node before | Node after |
|---|---|---|---|---|---|---|---|---|
| xlsx small | 0.842 | 1.179 | 0.934 | 0.853 | 1.005 | 0.906 | 4.51 | 4.62 |
| xlsx large | 446.3 | 1570.7 | 434.9 | 444.1 | 1014.8 | 433.3 | 792.9 | 744.5 |
| docx small | 0.391 | 0.414 | 0.389 | 0.370 | 0.409 | 0.359 | 0.580 | 0.592 |
| docx large | 1.787 | 4.151 | 1.717 | 1.779 | 3.344 | 1.600 | 3.878 | 3.773 |
| text small | 0.268 | 0.808 | 0.264 | 0.267 | 0.486 | 0.243 | 2.398 | 2.375 |
| text large | 49.1 | 67.5 | 48.0 | 49.0 | 63.3 | 47.8 | 43.0 | 44.0 |
| html small | 1.060 | 1.141 | 1.147 | 1.044 | 1.096 | 1.118 | 1.447 | 1.453 |
| html large | 317.0 | 323.0 | 322.7 | 309.0 | 320.9 | 321.5 | 72.8 | 72.5 |
| mhtml small | 1.395 | 1.487 | 1.503 | 1.395 | 1.488 | 1.451 | 1.379 | 1.460 |
| mhtml large | 130.2 | 134.1 | 133.1 | 131.3 | 133.6 | 131.9 | 64.1 | 64.3 |
| pdf small | 0.975 | 1.056 | 0.996 | 1.036 | 1.108 | 1.063 | refused | refused |
| pdf large | 2374.7 | 2386.7 | 2383.4 | 2369.1 | 2381.2 | 2399.9 | refused | refused |

Closed: xlsx large, docx small and large, text small and large are at or below the hand-written
reader, pure and compiled. **NOT closed, reported:** `xlsx-small` is +0.09 ms pure (1.11x) and
+0.05 ms compiled (1.06x), every one of its seven rounds above the before rounds; profiled warm it
is 450 us against 402 us, spread over `dateFormats` (+9 us), `worksheetTargets` (+9), `sniff` (+7),
`mediaIndex` (+5.5) and the runtime `Map`'s `_js_dispatch` (75 calls a read). `html-small` (+8% /
+7%) and `mhtml-small` (+8% / +4%) moved 0.05-0.1 ms the same way, as they had at J96-4 (their
large rows are within 2-4%: the time is in `HTMLParser` and `email`); they were not profiled
further. The options: three more seams (`dateFormats`, `relTargets` / `worksheetTargets`, `mediaIndex`:
about 60 lines more per runtime), or an emitter rule that calls a method of an imported adapter
class directly instead of through `_js_dispatch`; neither is a respelling, so both wait for the
owner. The charset rows are the CPython call they were and did not move, except `gbk`, whose
rounds are bimodal on this host (1.1-1.3 or 2.4-2.8 ms): the before trees landed in the fast mode in
two (pure) and four (compiled) of seven rounds, the after trees in none (best 1.14 -> 2.34 pure,
1.17 -> 2.50 compiled; J96-4's after build read 1.18 / 1.24). Unexplained, not chased: the bench
decodes after the docread rows in the same process, and the decode itself is unchanged.

**The compiled build counts.** Unchanged: 53 modules (no module added); the compiled gate at
f2ecf31f: `53 of 53 compile-set modules from extensions`.

**J96-X: the G8 review's findings fixed; the answers J96-4 moved are 0.40's again.** The
independent review (J96-R, at 72839ee7) found seven things; each was reproduced first, on
72839ee7 against f32caa4a, before anything changed.

1. *A zip left open.* `zipKind` closed its reader only in its `catch`; a library error the `catch`
   did not name (a stored member whose name is not UTF-8 under flag 0x800 raises
   `UnicodeDecodeError` out of `ZipFile`) left the file open until the collector ran (J96-R: +6
   descriptors after 50 refused sniffs). It closes in a `finally` now; `sniff`, `extract`,
   `extractXlsx` and `extractDocx` already did. `test_a_read_that_raises_anything_closes_its_zip`
   injects nine exception classes (`UnicodeDecodeError`, `ValueError`, `EOFError`,
   `RuntimeError`, `MemoryError`, `RecursionError`, `KeyboardInterrupt`, `OSError`,
   `BadZipFile`) at four members and checks every `ZipReader` opened is closed; the `-W error`
   check, which could not fail (`ZipFile.__del__` closes without a `ResourceWarning`), is replaced
   by a descriptor count in a child with the collector off (`test_no_file_descriptor_outlives_a_read`,
   its red twin `test_the_fd_count_sees_a_reader_left_open` with `close` a no-op).
2. *Names rebound on the shims.* Every module-level name of the hand-written modules at f32caa4a
   that one of their functions read at call time was rebound, one at a time, over a fixed
   workload, on f32caa4a, 72839ee7 and this tree: at 72839ee7, 35 docread and 22 repomap
   rebindings were ignored (the shim had copied a constant once, `_doc_column` held 16384, and a
   generated function called its neighbours' typed bodies directly). They reach the read again:
   the shims' `_sync()` copies each rebound constant onto the generated module before a call and
   bridges each rebound function (the original back when it is set back), 15 `[[rebound]]` rows let
   compiled code read them late, and the emitter rule G8-2 makes a module's own call of a
   rebound name go through the name (`tools/ts2py/RULES.md`, *J96-X*).
   `runtime-py/tests/test_shim_rebinds.py` holds 52 docread and 29 repomap rebindings (48 and 28
   names) to f32caa4a's answers, recorded from the f32caa4a tree
   (`runtime-py/tests/data/rebinds/f32caa4a.json`): red at 72839ee7 (4 of 5 tests), green at
   f32caa4a. Five docread names (`NS_R`, `OMIT_SIZE_CAP`, `OMIT_UNMAPPED`, `OMIT_UNREAD_PAGE`,
   `extract_pdf`) and three repomap names (`OMIT_BUDGET`, `OMIT_NO_DEFINITIONS`, `OMIT_SIZE_CAP`)
   changed nothing at f32caa4a over that workload and change nothing here.
   **Not restored, waiting for the owner:** the 42 private helpers the hand-written modules
   defined and the generated code now holds as its own functions (docread 30: `_cell_text`,
   `_sheet_rows`, `_zip_kind`, `_open`, `_read`, `_parse`, `_shared_strings`, `_text_kind`,
   `_date_formats`, `_media_index` ...; repomap 12: `_scan_tree`, `_render`, `_footer`,
   `_name_at` ...). They are no longer attributes of `bantamkit.docread` / `bantamkit.repomap`,
   so setting one adds a name nothing reads. Restoring them would mean keeping the hand-written
   functions beside the generated ones.
3. *Untested Python halves.* M1 (`doc_sheet_tally` charging the budget in characters) and M3
   (`doc_paragraph_rows` ignoring `<w:cr/>`) are red now, in `test_docread_seams.py` (wide
   non-ASCII rows at ten budgets; breaks mid-paragraph) and in `--suite docread`
   (`j96x-xlsx-budget-multibyte.xlsx`, `j96x-docx-breaks-mid-paragraph.docx`: 3 and 2 cases
   differ under each). J96-X's own pass: 50 mutants over every `doc_*` Python half J96-4 and
   J96-P added (the tally, cells, columns, shared strings, paragraphs, text rows, UTF-8, splits,
   charset, MIME, rels, error predicates, the binary-control and refusal seams, `close`), run
   against `test_docread.py`, `test_docread_seams.py`, `test_docread_ceilings.py`,
   `test_shim_rebinds.py` and then `--suite docread`: 45 killed by pytest, 1 by the suite only
   (`doc_decode_body`'s default charset), 4 survived. Two were closed with new questions
   (`htmlHead` at the edge of its 2,048-character window; the optional members' error set,
   `KeyError` included); two are equivalent and stay: `_doc_column` refusing more than 4 letters
   instead of 3 (any four letters are past column 16,384 and get the same sentence) and
   `doc_py_int` stripping before `int()` (which strips the same whitespace itself).
4. *Exception identity.* `DocumentReadError.__module__` is `bantamkit.docread` again (pickle,
   `repr` and the last traceback line as at f32caa4a), and a refusal is raised `from None` inside
   a handler of the library error the hand-written reader caught (`refusalFrom`,
   `missingMember`): `__context__` is that error and `__suppress_context__` is True, for
   `BadZipFile`, `KeyError`, `ParseError`, `NotImplementedError`, `RuntimeError` and
   `zlib.error` (`test_a_refusal_is_raised_from_none_over_the_library_error`, red at 72839ee7).
   J96-R's probe over its corpus: 28,319 of 28,333 answers compared (14 are keyed by an object
   address), 0 differ from f32caa4a with the exception's class, module, text, cause, context and
   suppression all compared.
5. *Hand-built documents.* `Document.part(key)` over parts whose names are not strings, `page(None)`
   and non-string rows answer f32caa4a's refusal or `AttributeError` text again (13 checks, 4 red
   at 72839ee7).
6. *Docs.* J96-P added five adapter rows and the method `close` on the existing `ZipReader` row
   (235 -> 240 `[[adapter]]` rows, `docseams.ts` 39 -> 44; corrected above and in RULES.md).
   `bantamkit.repomap` had 36 public module names at f32caa4a (no leading underscore, not a
   module, counted with `vars()`; 30 in `__all__`) and 35 at 72839ee7: `field`, the
   `dataclasses` import, was gone. Anything could import it, so it is back
   (`test_every_public_name_of_the_hand_written_module_is_still_there`; `docread`: 51 then and
   now).
7. *Record mode.* A conformance run with `BANTAMKIT_J96_RECORD` set writes pins instead of
   comparing them; its summary now reads `RECORD`, its last line says `RECORD MODE ... NOT a gate`,
   and it exits 3 (`test_a_run_that_records_pins_says_so_last_and_fails`; at 72839ee7 the same run
   printed an ordinary `FAIL` summary and exited 1).

Sweeps: J96-4's harness (1,818 files, 30,063 calls, 104 label files, 137 edge calls) writes
byte-identical answer files for the generated Python and for Node, and the generated Python's
equal to the hand-written base's. J96-3's repomap sweep: 17,700 calls, 0 differ from the
hand-written module, Python and Node, files identical to J96-3's; its 127 edge calls 0 differ
under a fixed `PYTHONHASHSEED` (one answer is the `repr` of a set, which a random seed orders
differently on any tree).

Timings, interleaved, best of 7, ms (J96-1's bench scripts and inputs, J96-4's `bench.py`; CPython
3.12.13, Node v26.13.0; before = 72839ee7, pure, and its compiled build from J96-P's gate; after =
e8e11dee, pure, and its compiled build from this unit's compiled gate):

| input | pure before | pure after | compiled before | compiled after | Node before | Node after |
|---|---|---|---|---|---|---|
| xlsx small | 0.977 | 0.965 | 0.908 | 0.921 | 4.58 | 4.58 |
| xlsx large | 435.0 | 427.4 | 431.4 | 428.0 | 788.8 | 791.9 |
| docx small | 0.407 | 0.419 | 0.356 | 0.411 | 0.605 | 0.549 |
| docx large | 1.664 | 1.729 | 1.680 | 1.665 | 3.767 | 3.787 |
| text small | 0.250 | 0.260 | 0.239 | 0.243 | 2.320 | 2.384 |
| text large | 48.0 | 48.0 | 47.5 | 48.0 | 43.2 | 42.9 |
| html small | 1.144 | 1.144 | 1.119 | 1.132 | 1.429 | 1.457 |
| html large | 322.1 | 318.9 | 319.9 | 322.2 | 73.0 | 72.7 |
| mhtml small | 1.478 | 1.474 | 1.457 | 1.404 | 1.507 | 1.424 |
| mhtml large | 130.5 | 129.3 | 132.7 | 131.6 | 63.9 | 64.3 |
| pdf small | 1.080 | 1.039 | 1.053 | 1.052 | refused | refused |
| pdf large | 2372.3 | 2380.7 | 2409.0 | 2394.5 | refused | refused |
| repomap repo copy | 1854.2 | 1851.0 | 1032.4 | 1028.8 | 388.9 | 393.7 |

Every row is within 4% but `docx small` compiled (best 0.356 -> 0.411, one fast before round;
medians 0.413 -> 0.436 ms). Warm (`timeit`, best of 7 x 300 reads) it is 142.0 -> 149.1 us pure and
131.4 -> 136.6 us compiled: about 5-7 us a read, the price of reading the rebindable names at call
time (one `_sync()` is 1.8 us; the `@_js_late` calls G8-2 adds). Reported, not closed: the late
reads are what item 2 restores. The charset rows are the same CPython call and did not move,
except `euc_kr` compiled after (1.13 -> 2.12), whose rounds are bimodal on this host (1.1-1.3 or
2.0-2.4 ms in every tree: the compiled after build landed in the slow mode in all seven rounds),
as `gbk`'s were at J96-P.

**The compiled build counts.** Unchanged: 53 modules; the regenerate commands above are
unchanged (no module added). The compiled build of e8e11dee: `53 of 53 compile-set modules from
extensions` (that gate run failed one test, the encoding gate over `test_shim_rebinds.py`, which
d9a08590 fixed); under that build `test_shim_rebinds.py` and `test_docread_seams.py` pass (77), so each
restored name binds in compiled code too (the generated `docread` / `repomap` load from `.so`).


**J98-2: the owner's G8 rulings of 2026-12-10 landed.** RULINGS (G8): DZ1 Python, DZ2 Python,
DZ3 neither (one reader error on both), DZ4 Python; DX1 Python, DX2 Python, DX3 / DX4 / DX7
Python, DX5 / DX6 Node; DC1 / DC2 ruled different ("no decoder on Node"), DC3-DC5 Node (UTF-8),
DC6 Python; DH1: the reader follows CPython 3.12's `HTMLParser` (as ported) on every Python; the
`.rels` path of a `.` / `..` member name: Node. The 42 private helpers no longer rebindable (J96-X
item 2) and the `docx small` cost (+5-7 us a read, J96-X) are ACCEPTED: nothing changes for them.

Each ruled file of `lib/reader_j96.mjs` is now in its `ruled` set (`G8_RULINGS`): compared side
to side with no `ruling:` (any difference fails) and held to ONE literal per side (`pin` in
`lib/reader_j96.pins.json`), red on the code before J98-2 (the new conformance tree run over
db0b5f5e's code). Where the ruled side is Python, its pin is the J96-1 Python pin unchanged
(Python did not move); where it is Node, the J96-1 Node pin.

| row | what moved | runtime | before -> after |
|---|---|---|---|
| DZ1 | `ZipReader.read` checks the LOCAL header's name (decoded under the local flag bit 11, strictly) against the central `orig_filename`, before the encrypted check, as `ZipFile.open` does | Node | rendered the sheet -> `... is damaged (File name in directory '<name>' and header b'<local>' differ.), so this reader cannot read it`; a local name flagged UTF-8 that is not lets `UnicodeDecodeError` escape, as on Python |
| DZ2 | `ZipReader.from` cuts a member name at its first NUL (`_sanitize_filename`) and keeps the whole name for the DZ1 check | Node | `xl/media/a\0b.png` listed whole (`what: "png"`) -> `xl/media/a` (`what: "?"`) |
| DZ3 | a central name flagged UTF-8 that is not: `ZipNameNotUtf8` (a new `[[adapter]]` error-class row: `ts2py.toml` 245 -> 246 rows, the `docseams.ts` rows 49 -> 50, Python half `DocZipNameNotUtf8`, raised from `ZipFile()`'s `UnicodeDecodeError`), worded by `zipKind` / `openZip` | both | Python: `UnicodeDecodeError` out of `sniff` and `extract`; Node: read with U+FFFD -> both: `DocumentReadError: <file> is a zip but the name of one of its members (b'<bytes>') is flagged UTF-8 and is not UTF-8, so this reader cannot read it` (migration row 82) |
| DZ4 | `normJoin` is CPython's `posixpath.normpath(posixpath.join(...))` statement for statement | Node | Target `worksheets/sheet1.xml/`: `has no xl/worksheets/sheet1.xml/` -> the sheet read |
| DX1 | `parseXml` keeps expat's amplification guard (`XML_SetBillionLaughsAttackProtection*` defaults, expat 2.6.3: refused once direct + indirect bytes >= 8 MiB AND their ratio to direct > 100, a C `float` division). Direct: the document's own bytes up to the reference's `;` (text) or the start tag's `>` (attribute), BOM and a CRLF's CR counted, in the declared encoding's width; indirect: the UTF-8 bytes of every replacement text, each nested one again, charged BEFORE it is parsed | Node | `&g;` (10^7 characters) rendered, 10^9 cost 8.5 s / 2.6 GB then `RangeError: Invalid string length` -> `... is not well-formed XML, so this reader cannot parse it` at every depth, 93-118 ms / 130-157 MB (below) |
| DX2 | `XmlElement.iter` walks an explicit stack, never `yield*` | Node | `RangeError: Maximum call stack size exceeded` near 5,000 levels -> read; 10^6 levels read |
| DX3 | a comment ends at its first `--`, which must be `-->` (content, prolog, internal subset, entity text) | Node | `<!-- c -- d -->`, `<!-- c --->` read -> not well-formed |
| DX4 | a processing-instruction target `xml` in any case is refused except the document's own lowercase declaration at its very start; `<?xml ...?>` in the internal subset or an entity's text too | Node | `<?XML x?>`, `<!DOCTYPE a [<?xml x?>]>` read -> not well-formed |
| DX5 | a declaration naming Shift_JIS (labels `shift_jis`, `shift-jis`, `sjis`, `x-sjis`, `csshiftjis`, `ms932`, `windows-31j`) is decoded as Node's `TextDecoder` does, then parsed as characters (`_doc_xml_as_port_reads`, adapters.py): cp932 refusing the single bytes 0x80, 0xA0, 0xFD-0xFF and mapping 0x1A / 0x1C / 0x7F to U+001C / U+007F / U+001A, ICU's table. UTF-7 (`utf-7`, `utf7`, `u7`, `unicode-1-1-utf-7`, `csunicode11utf7`) answers Node's `LookupError: unknown encoding: <label>`. J103-A4 (J102-A U1): the labels Node reads as EUC-JP, GBK or Big5 are decoded through `euc_jp`, `gb18030` and `cp950` (`_DOC_CJK_CODECS`), the residue pinned UNRULED for job E | Python | `ValueError: multi-byte encodings are not supported` out of `extract` -> read (`日本`); UTF-7: -> `LookupError: unknown encoding: utf-7` (migration row 83); EUC-JP / GBK / Big5 the same, since J103-A4 (migration row 163); GB18030 and EUC-KR the same, and UTF-7 one `DocumentReadError` naming the label on both, since J103-AY (migration row 168; *J103-AY: one answer for every declared XML encoding*) |
| DX6 | a declaration naming windows-874 (`windows-874`, `dos-874`, `iso885911`) is decoded as cp874 reading the bytes it leaves undefined (0x81-0x84, 0x86-0x90, 0x98-0x9F) as the code points of the same value (U+0081-U+009F less U+0085 and U+0091-U+0097), while 0x85 and 0x91-0x97 keep their cp874 characters (`…`, the curly quotes, `•`, `–`, `—`), measured equal to Node's decoder, on every CPython (3.14's own `windows-874` alias is cp874, which refuses those bytes) | Python | `LookupError: unknown encoding: windows-874` (3.11-3.13) -> read (`ไทย`) (migration row 84) |
| DX7 | the declaration's version is any run of `[A-Za-z0-9._-]`, empty included | Node | `version="2.0"` / `"1"` / `""` refused -> read; `"1:0"` refused on both still |
| DC1 / DC2 | nothing: `johab`, `cp950`, the four JIS X 0213 modules and the five `iso2022_jp_*` beyond 0208 stay as they are; `lib/charsets_j96.mjs` moves them from UNRULED to `G8_RULED_DIFFERENT`, a `ruling:` case each ("no decoder on Node"), STALE if they ever agree; J98-2 dropped their per-side pins and J98-X restored them (`charsets_j96.pins.json`, the J96-1 digests unchanged), so either side moving is red | neither | unchanged (ruled different) |
| DC3-DC5 | `_decoded_payload` (docread.py) reads `unicode_escape`, `raw_unicode_escape`, `charmap` and `punycode` as UTF-8 with replacement (`_UTF8_READ_MODULES`; J90-P8F's 3.12 punycode check is gone with it) | Python | `caf\u00e9` under `unicode_escape`: `café` -> `caf\u00e9`, a lone surrogate's `UnicodeEncodeError` out of `extract` -> read; `charmap` latin-1 -> UTF-8; `punycode` `bücher` -> `bcher-kva` (migration row 85) |
| DC6 | `contentCharset` reads `get_content_charset()` as `policy.default` does: `renderedContentType` is `email._header_value_parser.parse_content_type_header` ported statement for statement (CFWS and nested comments, quoted pairs, encoded words in quoted strings and phrases with `q` / `b` and a port of `binascii.a2b_base64` in both modes, RFC 2231 sections, the extended-value hacks, `MimeParameters.params` and `__str__`, `utils._sanitize`), then compat32's `_parseparam`, `utils.decode_params` and `get_content_charset`'s RFC 2231 triple (`policyParam`) | Node | `charset="c\p1252"`, `charset=cp1252 (comment)`: `caf�` -> `café`; `charset='cp1252'`, `charset=""cp1252""`: `café` -> `caf�`; `rfc2231-charset.eml`: `caf� au lait` -> `café au lait`; `charset*="utf-8''"` read -> `IndexError` escapes, as on Python |
| `.rels` of a `.` / `..` member name | `doc_rels_member_of` (adapters.py): a member with a `.` or `..` segment is looked up at Node's `posix.join(posix.dirname(m), '_rels', posix.basename(m) + '.rels')`, Node's `normalize` / `dirname` / `basename` / `join` ported statement for statement (`_node_posix_*`); every other member keeps `posixpath.join` | Python | `xl/./worksheets/sheet1.xml`: `xl/./worksheets/_rels/sheet1.xml.rels` -> `xl/worksheets/_rels/sheet1.xml.rels` (migration row 87) |
| DH1 | `_HtmlText` subclasses CPython 3.12.13's `HTMLParser`, vendored byte for byte as `runtime-py/src/bantamkit/_htmlparser312.py` (the `_argparse312` pattern; ruff-excluded), and the capped-`unescape` rebinding is built over that module's globals, so `HTML_UNESCAPE_BOUNDED` is True and the reaching set is empty on every interpreter | Python on 3.13.x / 3.14.x only | `<p>a</p><!--><p>b</p><!---><p>c</p>`: `a`,`b`,`c` -> `a`,`c` (migration row 86) |

The zip rows' edges are agreeing shapes now (`j98-zip-*` in `lib/reader_j96.mjs`): a local name
not UTF-8, a local name differing in case, a local name differing on an encrypted member (the name
check first), a sheet whose name holds a NUL in both headers (listed cut, read) and in one only
(damaged), a media name flagged UTF-8 that is not (DZ3). `test_docread_seams.py` asks the
`ZipReader` row's two halves the same calls over four zips for DZ1-DZ3 (`_j98_zips`), and the DZ4
pin it carried as a known difference is gone (a known difference that stops differing fails it).

The XML rows' edges are agreeing shapes as well (`j98-xml-*`: a comment ending `--->`, `--` in a
shared-strings comment, `<!---->`, `<?xml x?>` in the internal subset, `<?xml-stylesheet?>`
(read), `<?Xml?>` at the start, versions `""`, `1`, `1:0`, the 10^9 chain, a chain through an
attribute, a chain under the threshold (read), 100,000 levels in a cell, `MS932`, Shift_JIS bytes
0x7F / 0x1C / 0x80, Shift_JIS after a UTF-8 BOM, a windows-874 C1 byte, `dos-874`, `utf7`), and
`test_docread_seams.py` asks `parseXml`'s two halves 15 more inputs. Measured (J98-2 scratch,
`xmlcmp.py`): 283 hand-built comment / PI / version cases agree (125 differed on db0b5f5e); a
seeded sweep of 20,283 mutated documents moved 146 Node answers, every one to Python's, and left
no new difference (204 differ still, all present before: malformed markup Node's hand parser
reads that expat refuses, outside every G8 row); the amplification boundary (binary-searched on
the reference over 15 shapes: text, text after, attribute, CRLF, lone CR, BOM, two-byte and astral
characters, UTF-16 with and without BOM, latin-1, cp1252, two references, an attribute inside an
entity, character references; and the 8 MiB threshold side) is the same bit for bit, +-2 around
every boundary, 165 cases. The Shift_JIS and windows-874 decoders were compared with Node 26's
fatal `TextDecoder` over every 1- and 2-byte sequence, each also followed by `a` (131,328
sequences each): 0 differ.

DX5 NOT landed for EUC-JP, GBK and Big5: matching Node needs a decoder table the tree does not
have, so those three stay UNRULED (`lib/reader_j96.mjs`, their pins unchanged). Measured against
Node 26's `TextDecoder` (ICU): EUC-JP is the Shift_JIS decoder through the JIS row/cell
conversion plus `euc_jp` for 0x8E / 0x8F, except 25 sequences ICU reads and CPython does not
(0x8E 0xE0-0xE2, 0x8F 0xA2 0xB7, 0x8F 0xF3 0xA1 onward); GBK is `gb18030` with 0x80 as U+20AC
except 20 sequences GB18030-2022 moved (0xA3A0, 0xA6D9-0xA6F3, 0xA8BC, 0xFE59-0xFEA0, the
four-byte 0x8135F437); Big5 differs from `big5hkscs` / `big5` / `cp950` on 6,230 / 6,692 / 6,692
two-byte sequences (ICU maps 0x81-0xA0 leads to the Private Use Area). Labels Node resolves to
these encodings stay as they were, and so do the labels Python reads itself that Node maps to
windows-874 (`tis-620`, `iso-8859-11`: 20 and 15 of 116 probe documents differ, before and
after) and the labels Node does not know that Python routes to a multi-byte codec (`ms_kanji`,
`cp932`: Node `LookupError`, Python `ValueError`).

*J103-A4 (J102-A U1; owner ruling Q10 of 2026-12-11).* DX5 landed for EUC-JP, GBK and Big5 as far
as CPython has a table: the Python half decodes every label Node's `TextDecoder` reads as one of
them (after `_` -> `-`: 3, 7 and 5 labels; `gb_2312` and `gb_2312-80` are no label to Node once
the `_` is a `-`) through the CPython codec nearest Node's table, before expat, as it decodes
Shift_JIS. Measured over every one- and two-byte sequence, the 0x8F three-byte row and the
0x81-0x84 four-byte rows (J103-A4 scratch, Node 26 fatal `TextDecoder` against each candidate):
`euc_jp` 15,418 apart (`euc_jis_2004` 19,231, `euc_jisx0213` 19,221), `gb18030` 229 (`gbk`
42,442), `cp950` 15,510 (`big5` 15,564, `big5hkscs` 15,524 but 13,497 of them both reading,
differently). The sequences still apart are the table job E owns: one per codec is pinned UNRULED
with "job E" in its text (`j103-xml-decl-{euc-jp,gbk,big5}-residue.xlsx`), and the three DX5 files
are ruled (`G8_RULINGS`). The 25 / 20 / 6,230 counts above were J98-2's, over other sequence sets.

The charset rows' edges are agreeing shapes (`j98-charset-*`: a comment before the value, RFC 2231
plain / sectioned / quoted, an encoded word inside the quotes, a comment that never closes, a quote
inside a comment, an unquoted duplicate, the empty RFC 2231 value (`IndexError` on both), a UTF-16
RFC 2231 value cut short (`UnicodeDecodeError` on both), and parts labelled `raw_unicode_escape`,
`charmap`, `punycode`). The old ruling "RFC 2231 charset continuations on Node" (`rfc2231-charset.eml`,
`docread.mjs` and `runtime-ts/test/docread.test.mjs`) went STALE with DC6 and is retired: the file is
compared like any other. Measured (J98-2 scratch, `mimecmp.py`, `mimeLeaves` on both halves, base and
new): 30,000 parameter-shaped headers (names `charset`, `charset*`, `charset*N*`, values quoted,
commented, RFC 2231, encoded) moved 19,838 Node answers, every one to Python's, 0 differ after; two
seeded sweeps of 20,000 and 30,000 random headers moved 1,189 and 1,710 Node charsets, 0 charsets
differ after, 0 new differences.

The `.rels` row's measurement (J98-2 scratch): over 15,390 member names built from `xl`, `a.xml`,
empty, `.`, `..`, `...`, `_rels`, `x/`, `/`, `a b`, `.a` (one to four segments) and 60,000 random
names over `/`, `.`, `a`, `b`, the ported Node functions answer what `relsMemberOf` answers on Node
for every one; the Python half moved on the 6,898 names with a `.` / `..` segment, each to Node's
answer, and on no other. 4,029 names WITHOUT such a segment still differ and are NOT changed,
because the ruling names `.` / `..` only: a doubled `/` (`a//b.xml`: Node folds it, `posixpath`
keeps it) and a trailing `/` (Node's `dirname` / `basename` skip it, `posixpath`'s do not). Both are
reachable the same way (a `/`-rooted Target used as written). Reported to the owner, not decided.
**Landed in J103-A4 (J102-A U6 (d), ruling Q10): one member-path rule.** `relsMemberOf` and
`posixDirname` (the base a relative Target resolves against) are Node's on both halves; over the
same 75,390 names the Python half moved on the 16,012 that differed, each to Node's answer, and on
no other; `posixDirname` alone moved the join of `../media/image1.png` on 15,736 of them, every one
a doubled or a trailing `/` (`j103-rels-of-{double,trailing}-slash-member.xlsx`, ruled).

Pre-existing, outside every G8 row, found by that sweep and NOT changed: `get_content_type()` reads
the RENDERED header on Python and the raw one on Node, so a `Content-Type` whose type carries a
comment, a stray quote or junk before the first `;` (`text/plain(c)`, `text/plain "q"`,
`/=?utf-8?q?x?=`) answers a different type: 1,027 of 20,000 and 1,545 of 30,000 random headers, the
same counts before and after J98-2. By the same construction (read from the code, not swept): a
multipart's `boundary` (the same `get_param` over the raw header on Node), and the `IndexError`
Python raises for an empty RFC 2231 value of any OTHER parameter (`x*="utf-8''"`), which Node
reads. Reported to the owner, not decided (J98-2). **Landed in J103-A4 (J102-A U6 (a)-(c), ruling
Q10).** Node reads the type and the boundary off the header as `policy.default` renders it
(`renderedContentType`, `policyParam`, `collapse_rfc2231_value`, `rstrip`), and the `IndexError`
the header parser lets out (an empty RFC 2231 value, a name ending `*` with nothing after it, which
`hvParameter` now raises too) reaches the user on both as one refusal, `<name> is a MIME message
but one of its headers cannot be parsed, so this reader cannot read it` (`isMimeHeaderUnparsable`,
a new `[[adapter]]` row). The examples above answer ALIKE at the type on e02a96dd (measured: the
type differed only for an encoded word or 8-bit bytes, the rendering not the split); over the same
20,000 + 30,000 random headers Node moved 2,572 leaf and 2,522 multipart answers, every one that
differed, and the 10 of 19 boundary shapes that differed; 0 differ after, 0 moved where the sides
agreed. The agreeing `j98-charset-rfc2231-empty-value.mht` moved on both, from the bare
`IndexError` to the refusal.

Pre-existing, outside every G8 row, found by the amplification probe: expat 2.6.3 refuses a
document in a single-byte or UTF-16 encoding whose internal entity holds a reference and more than
about 1,024 bytes (`<!ENTITY e "&d;&d;...">`, 342 references: "undefined entity"), where the port
reads it; UTF-8 documents are read on both. Pinned nowhere, reported to the owner (J98-2).
**Landed in J103-A4 (J102-A U6 (e), ruling Q10).** The cause is expat's default handler, not the
entity: in a document expat converts to UTF-8 as it reads (any encoding but its own `UTF-8` and
`US-ASCII`, so `utf8`, `ascii` and every UTF-16 too), a markup-declaration literal no handler takes
(an entity value, general, parameter or duplicate; an `ATTLIST` default; an `ENTITY` / `NOTATION`
system literal; not the `DOCTYPE`'s own) reaches `_elementtree`'s default handler in pieces of at
most 1,024 bytes of whole UTF-8 characters from the opening quote, CRs of CRLF counted, and a piece
of two bytes or more starting with `&` is "undefined entity" plus its first 100 bytes. `parseXml`
refuses the same pieces (`expatChunkCheck`), after the literal's own checks; over the swept
documents (11 literal and markup shapes x 10 encodings x 5 fills x 4 references x lengths around
1,024 and 2,048) Node moved on the 1,120 that differed, and on no other, 0 differ after; 27 edge probes (BOMs, labels,
CRLF, two-byte characters at the cut, a 100-byte cut through a character) agree.

**J98-3: the owner's repomap rulings of 2026-12-10 landed.** RULINGS (G8, the 13 repomap calls):
path (4) Python, OS path semantics; NUL (2) Node; options `None` (5) Node; non-integer (2) both
refuse with one sentence. Each ruled call of `lib/repomap_j96.mjs` is in its `RULED` table: compared
side to side with no `ruling:` and both sides held to ONE literal (`pin` in
`lib/repomap_j96.pins.json`), each group red on the code before its own commit (the new
conformance tree run over the previous commit's code: path 12 failures over a2059e88, NUL 4, `None`
10, non-integer 6). Where the ruled side is Python the literal is the J96-1 Python pin unchanged,
where it is Node the J96-1 Node pin; the non-integer literal is the new sentence. Two NEW
differences found on the way are not ruled and stay pinned UNRULED per side:
`files-entry-with-a-trailing-slash` and `walk-holding-a-nul` (below). Four agreeing calls are new
(`walk-through-a-link-into-a-subdir-then-dotdot-twice` and
`files-absolute-entry-through-a-link-then-dotdot`, ruled; `iterations-2.5-empty-tree`,
`per-file-1.5-nothing-to-cut`, plain): `--suite repomap` holds 29 J96-3 calls, 15 ruled, 2 UNRULED.
J98-X moved the last two into `RULED` as the non-integer ruling's other edge, each held to one
literal too: 17 ruled, 2 UNRULED. J103-A4 landed the two UNRULED ones (J102-A U2, U3; ruling Q10 of
2026-12-11): 19 ruled, 0 UNRULED.

*Path (Python).* `walkSources` and the scan join with `pyJoin` (`PurePath`, `memory/pyfs.ts`) where
they joined with `path.join`; on Python the generated module now calls the `py_join` adapter
(`str(PurePath(...))`, what the shim's `Path(directory) / name` rebinding answered), so the shim's
`_path_join`, its rebinding of `_generated.path_join` and the `[[rebound]]` row are retired.
(Rebinding `repomap._path_join` never had an effect at base: the shim assigned the function to
`_generated.path_join` once, at import, so a later `repomap._path_join = ...` changed nothing the
map read; measured by J98-X on 2ea1bd8e, `repo_map` answered the same with it rebound to a
function that raises. Since J98-3 the name is gone.) A
`files` entry joins through `pyJoinKeepingTrailingSep`, a new `[[adapter]]` row (`ts2py.toml` rows:
the path_join `[[rebound]]` out, one `[[adapter]]` in) whose Python half is `py_join`: `PurePath`
also drops a trailing separator, which no ruled call names, so Node keeps it as 0.40 did and the
difference is pinned NEW and UNRULED (`files-entry-with-a-trailing-slash`: `files: ['a.py/']`
stats `a.py` on Python, its 39 bytes counted under `unknown-language`, and fails on Node, 0 bytes).
**J103-A4 (J102-A U2): Node moved.** The scan joins a `files` entry with `pyJoin`, the separator
dropped, and `pyJoinKeepingTrailingSep` and its `[[adapter]]` row are retired; the call is ruled
(`RULED_TRAILING_SEP`). Over the 703-call sweep Node moved 8 answers (four `files` lists ending in
`/`, each with and without a focus), every one to Python's base answer.
Labels do not move: a walk label is the prefix and the name, a `files` label the entry as given
(`link/../top.py`, an absolute entry as written). Two calls are new and ruled the same way
(`walk-through-a-link-into-a-subdir-then-dotdot-twice`, `files-absolute-entry-through-a-link-then-dotdot`).

The sweep (J98-3 scratch, `specs.py` / `run.py` / `run.mjs` / `classify.py`): 703 calls of
`repo_map` and `walk_sources` over one tree (`other/link -> ../real`, a root-level `dl -> real`, a
file link, a dangling link, a non-ASCII directory, a seven-definition file): 34 roots, each mapped
and walked (plain, `/`, `//`, `/.`, through the link and up once and twice, relative to the cwd,
missing, a file, NUL); 37 `files` lists under three roots, with and without a focus; every option
over 21 values under four roots; 27 option combinations. Base (a2059e88) against the path change:
Python 0 of 703 answers moved; Node 76 moved, every one to Python's base answer, none of them a call
where the two agreed before (all hold a `..`, an absolute entry, or both). Cross-runtime differences
are 180 of 703 after the path change, against 256 before; every one left is a NUL, an option, or the
trailing separator.

*NUL (Node).* `repo_map` no longer raises for a NUL in the root (`_refuse_nul_root`) or a `files`
entry (`Path.stat()`): the generated walk catches the listing's `ValueError` (its `catch` lowers to
`except Exception`) and answers an empty map; the scan's `stat` and read of the entry fail inside
their `catch` and count it under `unreadable-bytes`, as on Node (Python migration row 88, CHANGELOG
Python 88). Python 14 of 703 answers moved, each to Node's answer; Node 0. NEW and not ruled: a
direct `walk_sources` call over a root holding a NUL still raises on Python (`_refuse_nul_root`
kept for it) and answers `[]` on Node; the ruling names `repo_map`, so it is pinned UNRULED
(`walk-holding-a-nul`). **J103-A4 (J102-A U3): Python moved.** `_refuse_nul_root` is deleted, so a
direct `walk_sources` over such a root is the generated walk's empty walk, as on Node; ruled
(`RULED_WALK_NUL`). Over the 703-call sweep Python moved 2 answers (the two NUL walks), both to
Node's; cross-runtime differences are 83 after, against 93 on e02a96dd, every one left an option.

*Options `None` (Node).* The shim reads `None` for `budget`, `damping`, `iterations` or `per_file`
as the option's default (the values `repo_map`'s signature holds, `_OPTION_DEFAULTS`) before
anything else, so the map is the default's and `RepoMap` reports the default (Python migration row
89, CHANGELOG Python 89). Python 41 of 703 answers moved, Node 0: 35 to Node's answer, and 6
option combinations (`iterations=None` with `per_file=1.5` or `NaN`) from the `iterations` TypeError
to the `per_file` one, the next difference in line (1.5: the non-integer ruling below; NaN: not
ruled). `pagerank` and `select_definitions` called directly are not named by the ruling and keep
their answers to `None`.

*Non-integer (one refusal).* The sentence, worded in the `repo_map` tool's refusal style (`budget
must not be negative; got -1`), one for both runtimes: **`iterations must be an integer; got
<value>`** and **`per_file must be an integer; got <value>`** (`nonIntegerRefusal`, `repomap.ts`;
a `TypeError` on both; the shim re-raises the generated `_JsTypeError` as `TypeError`). The name is
the Python keyword on both runtimes (Node's option is `perFile`; the MCP `repo_map` tool takes only
`root`, `focus` and `budget`). What is
refused: a FINITE number that is not an integer (`isFraction`: `2.5`, `1.5`, `0.5`, `-2.5`), and
only where v0.40.0's Python raised, so no call that agreed moves: `iterations` when the tree has a
node to rank, `per_file` when it is above 0 and a ranked file holds more definitions than it
(`selectDefinitions`' own test). Over an empty tree, or with nothing to cut, both still answer and
echo the value (`iterations-2.5-empty-tree`, `per-file-1.5-nothing-to-cut`; agreeing cases, each
held to one literal since J98-X).
`pagerank` and `select_definitions` called directly are not named and keep their answers. CHANGELOG
Python 90 and npm 24, Python migration row 90. Sweep (the None sweep against this one): 38 of 703
calls moved, on both runtimes, every one a call where the two disagreed before and agree after; no
other call moved on either side. Among them `iterations=-2.5`, `0.5`, `1.5` and `per_file=0.5`,
`2.5` (the ruled class beyond the two named values), and `iterations=NaN` with `per_file=1.5`,
where Python's `range()` TypeError gives way to the `per_file` refusal on both.

The refusal's reach, measured by J98-X on both runtimes (J98-R's list): EVERY finite non-integer
is refused where the rank runs or a file would be cut, the smallest and the nearest-to-integer
included: `1e-7`, `5e-324`, `0.30000000000000004`, `-0.5`, `123456789.25`, `1.0000000000000002`
and `2.5e-10` for `iterations`, each named in the sentence as JS prints it on both (`got 1e-7`,
not Python's `1e-07`); for `per_file` the same values where a ranked file holds more definitions
than the value and it is above 0 (`-0.5` and `123456789.25` answer, as at base, over a two-definition
file). When both are bad the `iterations` sentence wins (`iterations=2.5, per_file=1.5`: `iterations
must be an integer; got 2.5`), and either sentence wins over a bad `damping` or `budget`
(`damping='x'` or `1.5`, `budget='x'` or `-1`: the refusal, where v0.40.0's Python raised its own
TypeError, `can't multiply sequence by non-int of type 'float'` for `per_file=1.5, damping='x'`).
A consequence of the `None` ruling, not of this one: `iterations=None, per_file='x'` raised
`'NoneType' object cannot be interpreted as an integer` on v0.40.0's Python and now raises what
`per_file='x'` alone raises, `'<=' not supported between instances of 'str' and 'int'`; Node
answers both with a map reporting `perFile` `'x'`. A non-number option value is one of the
unnamed values below (not ruled).

Option values the rulings do not name, answered today (J98-3 sweep, not changed; a tree with a
file to rank; over an empty tree every value below answers alike and echoes the value):

| option | value | Python | Node |
|---|---|---|---|
| any | `0`, `-1`, negative fractions for `budget` / `damping` / `per_file`, `True`, `False`, `2**31` and `1e300` (except `iterations`) | the map (same) | the map (same) |
| `iterations` | `2.0` | `TypeError: 'float' object cannot be interpreted as an integer` | 2 rounds |
| `iterations` | NaN, `-inf` | the same TypeError | 0 rounds |
| `iterations` | `inf`, `1e300` | the same TypeError | does not return (20 s probe) |
| `iterations` | `2**31` | does not return (20 s probe) | does not return (20 s probe) |
| `iterations` | `"3"`, `"x"` | `TypeError: 'str' object cannot be interpreted as an integer` | the map (`round < "3"`, a JS comparison) |
| `per_file` | `2.0` with a file to cut | `TypeError: slice indices must be integers or None or have an __index__ method` | cut to 2 |
| `per_file` | NaN | the same TypeError | every definition cut |
| `per_file` | `inf`, `-inf` | the map (same) | the map (same) |
| `per_file` | `"3"`, `"x"` | `TypeError: '<=' not supported between instances of 'str' and 'int'` | the map (a JS comparison) |
| `damping` | NaN, `inf`, `-inf` | `ValueError: cannot convert float NaN to integer` | the map |
| `damping` | `"3"`, `"x"` | `TypeError: can't multiply sequence by non-int of type 'float'` | the map |
| `budget` | `"3"`, `"x"` | `TypeError: '>' not supported between instances of 'int' and 'str'` | the map (a JS comparison) |
| `budget` | NaN, `inf`, `-inf` | the map (same) | the map (same) |

The whole of J98-3, a2059e88 against the last commit, over the same 703 calls: Python 90 answers
moved, Node 114 (166 calls), none of them a call where the two agreed before; 163 of the 166 agree
after, and the 3 that do not are `iterations=None` with `per_file=NaN` (no longer the `iterations`
TypeError on Python, now the `per_file` NaN one, which is not ruled). Cross-runtime differences: 256
before, 93 after, every one a NaN, an infinity, `2.0`, a string, the trailing separator or the
direct `walk_sources` NUL above. `repo_map` and `walk_sources` over a copy of this repository
(2,349 files, a focus) answer byte-identically before and after on each runtime (a sha256 of the
text, the ranks, the omissions and the walk).

Timings, interleaved, best of 9 (Node) and of 6 (Python) per row, ms, `repo_map(root)`, a2059e88
against the last commit (CPython 3.12.13 pure, Node v26.13.0), while another job ran on the host:

| input | Python before | Python after | Node before | Node after |
|---|---|---|---|---|
| repository copy (2,349 files, 886 nodes) | 1931.5 | 1918.4 | 401.3 | 394.8 |
| `bantamkit` package (132 nodes) | 359.8 | 361.3 | 72.5 | 72.3 |

The path change alone (its own run): 1947.7 / 1938.4 and 358.1 / 359.1 Python, 399.4 / 402.1 and
73.3 / 73.6 Node. No row moved beyond run-to-run noise (under 1 %). The compiled build was not timed.

### G9 as it stands (#316 G9)

**J97-2: `versioncmp` and `updatecheck` generated.** `runtime-ts/src/versioncmp.ts` and
`runtime-ts/src/updatecheck.ts` are compiled in the G1-G9 call (the regenerate commands under
*Generated modules*) to `_generated/versioncmp.py` and `_generated/updatecheck.py`. No emitter rule
or runtime helper is new; eight adapter rows and five `[[rebound]]` rows are (`tools/ts2py/RULES.md`,
*J97-2*).

- *Moved, not copied.* `compareVersions` left `npminstall.ts` for `versioncmp.ts`;
  `npminstall.ts` and `selfupdate.ts` re-export it, so Node's callers and answers are unchanged
  (`npm test`; `test/updatecheck.test.mjs` pins the binding identity and the new modules' imports).
- *Seams.* What a version part is and how two keys order (`versionseams.ts`), and the read, the
  parse, the trim, the `{name}` fill, the update command and the record key (`updateseams.ts`) are
  not compiled: each is an adapter row whose Python half is the hand-written code. So V1-V4 and
  U1-U4 (J97-1, `tools/conformance/lib/g9_j97.pins.json`, UNRULED) kept Python's answers, and the
  pins did not move. Where a ruling later says "as Node" for one of them, that row is the one to
  swap for a compiled port. (Ruled 2026-12-10; J97-L landed the rulings, *G9: the owner rulings of
  2026-12-10 landed* below.)
- *Pre-releases (#316 J103-A5).* Until J103-A5 both runtimes ordered `0.31.0` BELOW `0.31.0rc1`
  (`rc1` a text part above every number; `rc10` below `rc9`), wrong by PEP 440 and semver and the
  same wrong on both, pinned so by `--suite cli` (`update/PINNED PER SIDE: 0.31.0 sorts BELOW
  0.31.0rc1 …`), `--suite updatecheck` and the J97 `compareVersions` literals. BOTH moved:
  `versioncmp.ts` (compiled) cuts a pre-release in either registry's spelling (PEP 440 `aN` / `bN`
  / `rcN` as PyPI serves it, semver `-alpha.N` / `-beta.N` / `-rc.N` as `publish.sh` maps it) off
  before the keys are built, orders the release parts first, then the phase (`a` < `b` < `rc` <
  final) and its number by the same dotted rule; `1.0.0rc1` equals `1.0.0-rc.1`. Each runtime
  still reads the spelling of its own registry (PyPI's `pypi` record key and `__version__`, npm's
  `npm` key and `package.json`; F21, forced), and both spellings order alike on both. Held by
  `update/a final release orders above its pre-releases, on both sides, against this file` (nine
  pairs as literals), the updatecheck arms `available/prerelease-installed*`,
  `ahead/release-over-its-prerelease*`, `current/prerelease-two-spellings`; migration row 166,
  CHANGELOG Python 166, npm 41 (was 300; J103-AX). Anything else (`.dev1`, `.post1`, `1.0.0-0`) orders by the dotted
  rule as before.
- *The shim.* `bantamkit/updatecheck.py` keeps every public name of the hand-written module (31,
  counted with `vars()` at e2aabb5f, `test_every_public_name_of_the_hand_written_module_is_still_there`),
  `UpdateStatus`, `_home` / `record_path` (read by the shim, so a rebinding reaches them as before),
  `update_command`, `_latest_in`, `_checked_date`, `_VERSION`, `_DATE_PREFIX` and `KEY`. `_sync()`
  hands the generated module each constant and, for a rebound function or pattern, a bridge (a
  `[[rebound]]` row each, so the compiled module reads it too); it runs only after a name of the
  module was set or deleted (the module's class marks it), so an unpatched call pays one global
  read. 28 rebindings answer as e2aabb5f's module did (`test_shim_rebinds_updatecheck.py`; `KEY`
  is inert there and here: every default was bound at definition time).
- *Values no JSON text holds.* The generated code reads JS values; `decide` called directly with a
  record whose key is not a `str`, or whose entry is a tuple, a set or an object, is handed a view
  that reads `record.get(key)` as the hand-written module did, and a record that is not a `dict` is
  no record (`test_a_direct_decide_reads_the_record_as_the_hand_written_module_did`, red with the
  view switched off). A comparator a caller rebinds is read by Python's `<` and `==`
  (`False` is current, `None` raises `TypeError`; `test_a_rebound_comparator_is_asked_by_pythons_rules`).
- *The cycle.* The hand-written `updatecheck` imported `selfupdate` (for `PROGRAM` and
  `compare_versions`), and `selfupdate.record_update` imported `updatecheck` inside the function to
  break the loop. Now `selfupdate` imports `PROGRAM` and `compare_versions` from the generated
  modules and the shim imports neither `selfupdate` nor anything that imports it, so there is no
  cycle; `updatecheck.PROGRAM is selfupdate.PROGRAM` still holds (`--suite updatecheck`), and
  `record_update` keeps its import local for the network-free gate.
- *Edited tests (implementation details):* `test_updatecheck.py`'s import-set pin (the shim imports
  the generated modules instead of `selfupdate`; the generated modules are walked for imports,
  adapter names and writing calls instead); `test_selfupdate.py`'s defined-name sets
  (`_version_key` and `compare_versions` are no longer defined in `selfupdate.py`; `compare_versions`
  is still a name of it).
- *Not retired:* the `resolveEventLogPath` adapter row is `mcpreport`'s; neither module reaches it.

**Measured (J97-2; CPython 3.12.13 and 3.11.15, Node v26.13.0; macOS arm64).** A seeded sweep
(11,408 calls: 3,000 `compare_versions`, 7,204 `update_status` over 1,200 record files with BOMs,
undecodable bytes, NaN, duplicate keys, deep nesting and exotic whitespace, 1,204 `load_record` /
`read_record`) answers byte-identically on v0.40.0's hand-written Python, e2aabb5f's and this tree's
(3.12; 3.11: e2aabb5f's and this tree's identical), and Node's answers are identical before and
after. Python against Node: 867 calls differ, every one a V1-V4 or U1-U4 case. 1,877 edge calls
(non-`str` keys and installed versions, tuple / set / object / subclass entries, `toString` and
`constructor` keys, odd paths and commands) and 8 read-only observations (a lone surrogate in a
foreign record, an empty `HOME`) are identical on all three Python trees.

Timings, interleaved, best of 7, one process per tree and workload, ms (J97-1's method and record
fixture, J97-2's `perf/run.mjs`; sandboxed environment, scratch HOME; before = e2aabb5f pure and
Node, and 885af931's compiled build (J96-X's gate; `updatecheck` and `selfupdate` were not compiled
there either); after = this tree pure and Node, and 38b92ed7's compiled build from this unit's
compiled gate):

| workload | pure before | pure after | compiled before | compiled after | Node before | Node after |
|---|---|---|---|---|---|---|
| import the four G9 modules | 99.50 | 95.59 | 97.52 | 96.43 | 10.84 | 11.10 |
| import `updatecheck` | 93.47 | 92.97 | 96.53 | 95.13 | - | - |
| update line, record present | 0.0200 | 0.0222 | 0.0201 | 0.0218 | 0.0136 | 0.0135 |
| update line, record absent | 0.0043 | 0.0051 | 0.0043 | 0.0051 | 0.0037 | 0.0038 |
| update line, default path | 0.0219 | 0.0251 | 0.0221 | 0.0245 | - | - |
| `compare_versions` | 0.0006 | 0.0007 | 0.0006 | 0.0007 | - | - |

Reported, not closed: the update line costs 0.8-3.2 us more a call (the generated decision's JS
value reads and `@_js_late` calls; a `_sync()` that ran its loop on every call cost 0.58 us twice a
line and now costs 0.013 us; the comparator went 0.0015 -> 0.0007 ms by making the whole order one
seam; the date prefix is a test and a slice). Importing the four modules costs 1-4 ms less. The
SessionStart path reads the line once per session. J97-R's re-measurement of the SessionStart
update line at 6edb3d10 (record present, against 2ea1bd8e): +4.4 us pure and +3.0 us compiled a
call, past the 0.8-3.2 us above, which stands corrected.

**The compiled build counts.** The compile set is 55 modules (54 generated and `_ts2py_runtime`);
`build_identity` answers `none (0 compiled, 56 interpreted)` on a checkout and `mypyc (55
compiled, 1 interpreted)` on the platform wheel (the compiled gate at 38b92ed7: `55 of 55
compile-set modules from extensions`). The regenerate commands above gain `versioncmp.ts` and
`updatecheck.ts`.


**J97-3: `mcpreport` generated.** `runtime-ts/src/mcpreport.ts` is compiled in the G1-G9 call to
`_generated/mcpreport.py`. No emitter rule or runtime helper is new; eleven adapter rows are added,
one retired, and twenty `[[rebound]]` rows are new (`tools/ts2py/RULES.md`, *J97-3*).

- *Seams.* The read of a log (`Path.read_text(errors="replace")`), the JSON parse
  (`stdlib312.json_loads`), the stamp (`parse_timestamp` whole), the call and error patterns, the
  sort (`sorted` with list keys), the lower median and the durations line, the bucket key (a
  tuple), a printed number (`f"{n}"`) and the platform are `runtime-ts/src/mcpreportseams.ts`, not
  compiled: each is an adapter row whose Python half is the hand-written code. M1 and M2 (J97-1)
  keep Python's answers and their pins did not move. Three divergences J97-1's beds did not reach
  are held the same way (ruled 2026-12-10 and landed by J97-L, below) and pinned UNRULED in `tools/conformance/lib/g9_j97.pins.json` (three new
  `--suite mcpreport` pins; the 19 recorded before are byte-identical):
  - *M3:* a failure message with U+2028 or CR after its colon and a second `' failed after Ns:`
    beyond it. Python's `.` crosses both, so the greedy capture is no tool name and the call is
    incomplete; JavaScript's stops, so the call failed. Recommend: Node.
  - *M4:* matched durations above 2^53 ms. Python orders and prints the integers the host wrote;
    Node prints doubles (`max=18014398509481985` against `18014398509481984`). Recommend: either.
  - *P1:* the `(session, tool)` and `(tool, outcome)` buckets. Python keys a tuple; Node joins the
    two with a NUL, so `("a\0b", "c")` and `("a", "b\0c")` share a bucket there. Only a direct
    call can reach it (no token a log yields holds a NUL); held by `test_mcpreport_seams.py`.
  A float window a direct caller passes prints `250.0` in Python and `250` in Node (the
  `numberText` seam; no log yields one).
- *The join.* The candidate edges are asked only of the calls of the event's tool, with the
  predicate and bounds the per-pair scan used: every pair when a tool has at most 4,096, a sweep by
  interval when it has more. Same edges, same order; a 5,000-call report is 12.6 times faster pure
  and 21 times compiled (below), and Node's 8.7 times.
- *The shim.* `bantamkit/mcpreport.py` keeps every public name of the hand-written module (31,
  counted with `vars()` at c975baf9, `test_every_name_of_the_hand_written_module_is_still_there`),
  its private patterns and helpers, the six dataclasses, `Path` in and out where it took and gave
  one, and the identity of what `join` returns (the matched and unmatched objects are the ones
  passed in). `build_report` with nothing rebound runs the generated pipeline whole, with no
  conversion. `_sync` hands the generated module each constant and, for a rebound function,
  pattern or class, a bridge; 36 rebindings answer as c975baf9's module did
  (`test_shim_rebinds_mcpreport.py`; `DEFAULT_WINDOW_MS` is inert there and here).
- *Retired:* the `resolveEventLogPath` adapter row; `_generated/statusline.py` imports the
  generated function.
- *Edited tests:* none.

**Measured (J97-3; CPython 3.12.13, Node v26.13.0; macOS arm64).** `--mcp-report` over 36 runs on
24 beds (copies of this machine's real host logs and both real event logs, never committed; empty,
a 30,000-call log with a rotated event log, a 6,000-call two-session log, a truncated last line,
undecodable bytes, CRLF and lone CR, a BOM, 26 odd JSON lines, nesting 1,000 and 100,000 deep, the
M1 / M3 / M4 shapes, sibling servers' directories, a Unicode slug, simultaneous calls, and the
darwin default root under a scratch HOME; padded, missing, empty and file roots): v0.40.0's
hand-written Python, c975baf9's, this tree's and its compiled build answer byte-identically on all
36; Node before and after on all 36; Python against Node differs on exactly the M1, M2, M3 and M4
beds. Direct calls (430 keys, 12,425 answers: every public function, `_candidates`, `_p50`,
`_lines_or_none`, six windows, dataclasses a caller built, NUL parts, float windows, `/` and `.`
event paths) are identical on the four Python builds but for two whose answer names each tree's own
working directory.

Timings, interleaved, best of 7, one process per tree and workload, ms (J97-1's method and fixture
generator, J97-3's `perf/run.mjs`; sandboxed environment, scratch HOME; before = c975baf9 pure and
Node, and J97-2's compiled build of c975baf9; after = this tree and 375e3aed's compiled build from
this unit's compiled gate):

| workload | pure before | pure after | compiled before | compiled after | Node before | Node after |
|---|---|---|---|---|---|---|
| a report over 5,000 calls | 1328.0 | 105.6 | 1333.5 | 63.3 | 248.8 | 28.5 |
| a report over 20 calls | 0.355 | 0.645 | 0.359 | 0.387 | 0.208 | 0.196 |
| import `bantamkit.mcpreport` alone | 97.0 | 110.5 | 98.8 | 99.2 | 10.2 | 10.1 |
| import `bantamkit.mcpserver` | 318.4 | 316.9 | 320.7 | 323.7 | - | - |

Reported, not closed: a 20-call report costs 0.29 ms more pure and 0.03 ms more compiled (the
generated code's JS value reads, measured stage by stage: the host scan +100 us, the join +100 us,
`render` +60 us; the stamp's arithmetic, a third of it, is now the `timestampMs` seam). Importing
the module alone costs 13.5 ms more pure, because the generated module imports `layers` for
`discover_project_store` at load where the hand-written one deferred it; `mcpserver`, which already
imports `layers`, loads one module more (0.2 ms) and its import time does not move.

**The compiled build counts.** The compile set is 56 modules (55 generated and `_ts2py_runtime`);
`build_identity` answers `none (0 compiled, 57 interpreted)` on a checkout and `mypyc (56
compiled, 1 interpreted)` on the platform wheel (the compiled gate at 375e3aed: `56 of 56
compile-set modules from extensions`). The regenerate commands above gain `mcpreport.ts`.

**J97-4: `hostinstall` generated.** `runtime-ts/src/hostinstall.ts` is compiled in the G1-G9 call to
`_generated/hostinstall.py`. One runtime rule is new (G9-1: `new Map(undefined)` is an empty Map);
twenty-three adapter rows are added, one retired, and twenty-eight `[[rebound]]` rows are new
(`tools/ts2py/RULES.md`, *J97-4*).

- *Seams.* What each runtime answers from its own library or launcher is
  `runtime-ts/src/hostinstallseams.ts`, not compiled: the paths, the read (`_read_config`), the
  write (`_write_config`, its indent, its non-ASCII and surrogate escapes, the temp file and
  replace, the mode, a symlink written through), the backup, the `claude` spawn, `this_command`
  (the venv base-interpreter answer J97-1 reported included; the owner's question), `hook_command`,
  the ownership probe, the conflict texts and truthiness. Each is an adapter row whose Python half
  is the hand-written code the shim keeps, read from `bantamkit.hostinstall` at call time.
  `installSelf` and the kept install stay Node-only. D1-D5 and D7-D14 (J97-1) kept Python's
  answers; their pins in `tools/conformance/lib/g9_j97.pins.json` did not move. (Ruled on
  2026-12-10 and landed by J97-L: *G9: the owner rulings of 2026-12-10 landed*, below.) Held the same way,
  found by this unit's direct-call sweep and reachable only by a direct call:
  - *D15:* the report's `command:` line. Python `rstrip`s U+001C-U+001F and U+0085; JavaScript's
    `\s` strips U+FEFF instead (the `commandLine` seam). Recommend: either; no launcher path holds
    one. **Ruled 2026-12-10: Node** (landed by J97-L).
  - an unknown host is named by `repr` (`"it's"`, `'\x00'`); Node quotes it as given (the `quoted`
    seam). **Ruled 2026-12-10: Node** (landed by J97-L).
  - `args` that is no iterable: CPython's `'NoneType' object is not iterable` (the shim's
    `list(args)`), not the spread's sentence. **Ruled 2026-12-10: each runtime's own** (a
    `ruling:` case, `--suite install`, `install("cursor", null, null)`).
  - the four ownership tests answer a `bool`: the compiled `_is_legacy_ours` answers `1` / `0`
    for its `or` chain (mypyc 2.4.1); the shim answers `bool(...)`. **Ruled 2026-12-10: the shim
    stays**, pending the reviewer's root cause.
  Held by `test_hostinstall_seams.py`.
- *Depth.* The shim's entry, the generated function and the seam are interpreted frames the
  hand-written `install` did not have. J97-4 gave them back to the recursion limit around each
  read, write and comparison (`_hi_level`), and J97-L raised the limit for every install and hook
  flag (`_headroom`); both raised it for the whole process, so two calls overlapping in two threads
  left a raised limit behind (2084 after 1000, J97-R) and CPython 3.11 died of SIGBUS in a 512 KiB
  thread where it had raised `RecursionError`. J97-X (S1) removed both: nothing in G9 sets the
  limit. The D12 limit (988) is held without it: the host file's dump falls back to `_dumps_flat`,
  `json.dumps(indent=...)` spelled with a stack of its own, where the encoder meets the limit (equal
  to `json.dumps` over 20,000 seeded values on 3.11-3.14 and 3,000 in the tests), and
  `_read_config` spells `json.loads` for a `str` two frames shorter (equal to
  `stdlib312.json_loads` over 30,000 mutated texts on 3.11-3.14). From the command line every
  shape (the top level, the entry, `--install-hooks`, `--remove-hooks`) is read and written up to
  988 levels and refused past it on 3.12, 3.13 and 3.14, as at 6edb3d10. **Moved on 3.11 only (a
  driver decision, J97-X, the owner may revisit):** CPython 3.11's C parser counts the caller's
  frames, so a file nested 987-988 deep is refused there from the command line (`... is nested too
  deeply ...`, exit 1), where 6edb3d10 wrote it and 2ea1bd8e died with a `RecursionError`
  traceback; up to 986 it is written, as at 2ea1bd8e. A direct call from deep in a caller's stack
  gets the file written (3.12 and later, any caller depth tried up to 900 frames) or that refusal
  (3.11), never a `RecursionError` (`test_hostinstall_seams.py`).
- *The shim.* `bantamkit/hostinstall.py` keeps every public name of the hand-written module (23,
  counted with `vars()` at 82fc1f3c) with its signature, every private name, the three refusal
  classes (the generated ones, named `bantamkit.hostinstall.*`), and the hand-written halves the
  seams read. Private helpers a test calls (`_is_ours`, `_planned_hooks`, `_read_hooks`, ...)
  convert to the tagged values and back, handing back the caller's own objects where the generated
  code returned them unchanged. `_resync` hands the generated module each rebound constant and
  class, and for a rebound function a bridge (a rebound refusal class through its builder, which
  the compiled module reads by name); 42 rebindings answer, and leave the bytes in a
  scratch HOME, as 82fc1f3c's did (`test_shim_rebinds_hostinstall.py`, recorded from the base tree).
- *Retired:* the `hasBantamkitHooks` adapter row; `_generated/tiers.py` imports the generated
  function (a `[[rebound]]` name, so rebinding `has_bantamkit_hooks` on the shim still reaches the
  hook tier).
- *Edited tests:* none.

**Measured (J97-4; CPython 3.12.13, Node v26.13.0; macOS arm64).** J97-1's sweep of `--install
<host>`, `--install-hooks` and `--remove-hooks` (226 scenarios, and five runs over copies of this
machine's three real host configs, never committed; plus ten under a HOME with a space and with Thai and an emoji):
v0.40.0's hand-written Python, 82fc1f3c's, this tree's and its compiled build leave the same bytes,
modes, links and backups and print the same output on every run, but for the frames of a traceback
(D2, D3, D11-D13: 20 runs, the last line identical); v0.40.0 differs from 82fc1f3c and this tree on
the same 20 runs. Python against Node agrees and differs on the same scenarios as J97-1 (197 of 197).
Direct calls: 697 (every public function and the private ones tests call, over odd types, 25 seeded
files per host with and without `--force`, symlinks, 14 settings shapes times 7 hook operations),
identical on 82fc1f3c, this tree and its compiled build.

Timings, interleaved, best of 7, one process per tree and workload, ms (J97-1's method and fixture
generator, J97-3's `perf/run.mjs`; sandboxed environment, scratch HOME, bytecode compiled in every
tree; before = 82fc1f3c pure, J97-3's compiled build and Node; after = this tree and its compiled
build):

| workload | pure before | pure after | compiled before | compiled after | Node before | Node after |
|---|---|---|---|---|---|---|
| `--install cursor` | 1.008 | 1.051 | 0.998 | 1.071 | 1.017 | 0.957 |
| hooks install + remove | 1.657 | 1.850 | 1.646 | 1.818 | 1.547 | 1.533 |
| import `bantamkit.hostinstall` alone | 93.8 | 93.4 | 95.3 | 95.5 | - | - |
| import `bantamkit.mcpserver` | 318.4 | 315.1 | 319.0 | 318.1 | - | - |

Reported, not closed: a hooks install + remove costs 0.19 ms more pure (+12%) and 0.17 ms more
compiled; `--install cursor` 0.04 ms more pure and 0.07 ms compiled (two earlier runs agree within
0.02 ms). Measured stage by stage on the pure build (1.117 -> 1.335 ms in a profiling harness): the
document's conversion to JS values and back is 0.088 ms of the 0.22 (`_tagged` 0.045, `_untagged`
0.043, a settings file of about 200 values read twice and written twice), and the rest is the
generated plan's JS value reads (`_planned_hooks` and `_without_ours` over `_JsMap`s) and the paths
the seams build again. No adapter row to a CPython primitive closes it without moving the plan back
into hand-written Python. The import cost of the SessionStart path does not grow.

**The compiled build counts.** The compile set is 57 modules (56 generated and `_ts2py_runtime`);
`build_identity` answers `none (0 compiled, 58 interpreted)` on a checkout and `mypyc (57
compiled, 1 interpreted)` on the platform wheel (the compiled gate: `57 of 57 compile-set modules
from extensions`). The regenerate commands above gain `hostinstall.ts`.

**J97-5: the self-update decision generated.** `runtime-ts/src/selfupdatecore.ts` is compiled in the
G1-G9 call to `_generated/selfupdatecore.py`: `updateDecide(installed, origin, body, seams)` (all of
`--update` once the index body is in hand: parse, record, compare, route, the installer through a
seam, the read-back, the report), `latestFromIndexPayload` and every sentence. No emitter or
runtime rule is new; thirteen adapter rows and three `[[rebound]]` rows are added, none retired
(`tools/ts2py/RULES.md`, *J97-5*).

- *Not compiled.* (J103-C1, 2026-12-11: ts2py now accepts `async` / `await` by erasure, owner
  ruling R1 superseding the 2026-12-02 one; this shell has not moved, see *G6 as it stands*.)
  The async shell stays hand-written per runtime (owner ruling 2026-12-02): on Node
  `selfupdate.ts` keeps `fetchIndex`, the installer spawn (`runInstaller`), `readInstalledVersion`,
  `upgradeCommand`, `update` (the fetch and its two refusals, then `updateDecide`) and `runUpdate`;
  in Python `bantamkit/selfupdate.py` keeps `fetch_index`, `run_installer`, `installed_version`,
  `upgrade_command`, `index_command` and `update`'s fetch. The mcp / identity edge is untouched
  (G10). `cli.ts` is still the only importer of `selfupdate.ts`.
- *Seams.* What each runtime answers from its own library is `runtime-ts/src/selfupdateseams.ts`,
  not compiled: the refusal class, `fill` (`str.format`), the article, the route table and its
  fields (pip's and npm's texts differ by construction), the JSON parse and the version path
  (pip's report, npm's top-level `version`), the record (`recordUpdate` / `record_update` whole:
  key, entry, stamp, key order, indent, trailing newline, mode 0600 against Node's umask mode,
  atomic replace), the command's rendering (`shlex.join`), the installer's printed words and its
  exit test. Each is an adapter row whose Python half is the hand-written code the shim keeps,
  read from `bantamkit.selfupdate` at call time. U2 / U3 (J97-1: `str.strip` against `trim()`)
  and the record's mode keep Python's answers; the pins in `tools/conformance/lib/g9_j97.pins.json`
  did not move. Python unpacks the installer's answer itself (`code, output = ...`, a three-item
  answer still a `ValueError`) and tests `code != 0`.
- *Depth.* The shim's entry, the generated function and the seam are interpreted frames the
  hand-written `update` did not have: a record nested 990 deep was written 991 levels deep at
  dfa1f2b3 and 989 before this was closed (CPython 3.12.13). The parse and the record seams give
  those frames back to the recursion limit for the call (`_su_level`, as J97-4's `_hi_level`).
  J97-X (S1) removed `_su_level` (it raised the limit for the whole process, and overlapping calls
  left it raised: 1003 after 1000, J97-R). A `RecursionError` out of the index parse is now the
  NOT_JSON refusal and one out of the record's `json.dumps` writes nothing (the update answers as
  for a record it cannot write). **Three narrow bands moved from an answer to a refusal (a driver
  decision, J97-X, the owner may revisit; migration row 110):** a record nested 992-993 levels
  deep on 3.12 pure (993 on the compiled build) is left as it was where 2ea1bd8e and 6edb3d10 wrote it;
  an index answer nested 990-991 deep on 3.11 is refused as not JSON where it was read. Past them
  the answer was a `RecursionError` traceback and is now the same refusal: a record nested
  994-9,997 deep on 3.12 is left as it was; an index answer nested 992 or more deep on 3.11, 9,998
  or more on 3.12, 9,999 on 3.13, 9,994 or more on the compiled build (D16) is refused as not
  JSON (the compiled bands measured at 9b5d2c3f against the 6edb3d10 compiled build: a record
  written to 993 levels then, to 992 now; an index answer a `RecursionError` from 9,994 then).
- *CLOSED by #316 J103-A3 (U7 / D16): the index answer and the update record are refused past
  512 levels (`PARSE_JSON_DEPTH`) before any parser sees them, on the pure and compiled builds,
  every CPython and Node; see *One fixed JSON depth*. As it stood:* *UNRULED, new, reported (D16; accepted by the owner 2026-12-10 as a documented compiled-build
  difference; since J97-X the index answer in the band is refused as not JSON, row 110; measured
  on CPython 3.12 only: 3.11 counts Python frames instead, 3.13 has its own budget and 3.14 none,
  and the compiled build was not measured there):* CPython 3.12 parses JSON against a fixed C recursion budget
  (`sys.setrecursionlimit` does not move it), and the compiled build's native frames spend 2-3 of
  it: an index answer nested 9995-9997 deep is refused (`... not with a version ...`) on the pure
  build and at dfa1f2b3, and a `RecursionError` on the compiled build (9996-9997 for
  `latest_from_index_payload` called directly). The same window exists since J97-2 for
  `updatecheck.load_record` (a record nested 9996-9997 deep: `unreadable` pure, `RecursionError`
  compiled, measured on dfa1f2b3's compiled build). No adapter can give C budget back on 3.12.
  Recommend: accept (pip never answers that nesting) or rule that the compiled build may refuse
  earlier. Pinned that 9000 levels are refused on both builds (`test_selfupdate_seams.py`).
- *The shim.* `bantamkit/selfupdate.py` keeps every public name of the hand-written module (40,
  counted with `vars()` at dfa1f2b3), `UpdateRefused` (still `class UpdateRefused(Exception)` of
  this module), the frozen `Origin`, `ROUTES`, `compare_versions` (re-exported), `run_installer`
  and every private name a test or `mcpserver` reads. The sentences and `PROGRAM` are synced to the
  generated module while rebound; `latest_from_index_payload` and `compare_versions` reach it
  through `[[rebound]]` rows and bridges. 37 rebindings, 31 of which change an answer, answer as
  dfa1f2b3's did and leave the same record in a scratch HOME
  (`test_shim_rebinds_selfupdate.py`, recorded from the base tree; red with `_resync` disabled).
- *Not an answer, reported:* a traceback through `update` has the generated frames in it (the
  missing-installer `FileNotFoundError`: same exception, last line, exit code and record), and
  the `NOT_JSON` refusal no longer carries the `JSONDecodeError` as its suppressed `__context__`
  (it was raised `from None` inside the `except`; now built after it).
- *Edited tests:* `test_selfupdate.py`'s network gate (`test_the_network_lives_in_exactly_one_function_of_this_module`)
  lists the module's names; the shim's helpers are added to its allow-lists (an implementation
  detail, as in J97-2).

**Measured (J97-5; CPython 3.12.13 and 3.11.15, Node v26.13.0; macOS arm64).** Direct calls of
`update` (with a stub fetch, installer and read-back) and `latest_from_index_payload`: 993 answers
(33 index-answer shapes and 4 odd types; 7 bodies x 9 installed versions x 12 origin shapes; 19
installer answers x 7 read-backs; 6 record states, missing, unreadable, a directory and
unwritable among them, through `update` and `record_update`; odd origins; 4 fetch failures x 3
timeouts; the constants), each with the installer's argv and the record's bytes and mode:
identical on v0.40.0's hand-written Python, dfa1f2b3, this tree and its compiled build on 3.12.13,
and on dfa1f2b3 and this tree on 3.11.15. The command line (`mcpserver.main()` with `--update`,
the package manager a stub, 60 runs over 7 shapes, 4 installed versions, 5 fetch failures, 4 index
answers, 7 installer outcomes and 5 record states): exit code, stdout, stderr, their interleaving,
the argv and the record identical on the three Python trees but for the checkout's own path and
the frames of one traceback (the missing installer). Node: `update` over 439 scenarios answers the
same before and after. Python against Node: `--suite updatecheck`, `--suite version` and
`--suite install`, J97-1's pins unchanged.

Timings, interleaved, best of 7, one process per tree and workload, ms (J97-4's `perf/run.mjs`;
sandboxed environment, scratch HOME, bytecode compiled in every tree; before = dfa1f2b3 pure, its
compiled build (J97-4's) and Node; after = this tree and its compiled build):

| workload | pure before | pure after | compiled before | compiled after | Node before | Node after |
|---|---|---|---|---|---|---|
| `update`, up to date | 0.1671 | 0.1769 | 0.1687 | 0.1742 | 0.1489 | 0.1453 |
| `update`, available, declined (checkout) | 0.1734 | 0.1812 | 0.1702 | 0.1776 | 0.1520 | 0.1521 |
| update line, record present (SessionStart) | 0.0231 | 0.0227 | 0.0222 | 0.0217 | 0.0137 | 0.0138 |
| update line, record absent | 0.0052 | 0.0051 | 0.0051 | 0.0051 | 0.0039 | 0.0039 |
| import `bantamkit.selfupdate` alone | 92.5 | 90.8 | 92.0 | 93.2 | 5.3 | 5.6 |
| import `bantamkit.mcpserver` | 314.9 | 317.0 | 317.8 | 316.2 | - | - |

Reported, not closed: the decision costs 0.008-0.010 ms more pure (+5-6%) and 0.007 ms compiled,
once per `--update`. The SessionStart line does not move; the import rows move within run-to-run
noise in both directions.

**The compiled build counts.** The compile set is 58 modules (57 generated and `_ts2py_runtime`);
`build_identity` answers `none (0 compiled, 59 interpreted)` on a checkout and `mypyc (58
compiled, 1 interpreted)` on the platform wheel. The regenerate commands above gain
`selfupdatecore.ts`.

**J97-P: the G9 perf residue.** Every row the units left above noise was measured again, interleaved,
best of 7 (median in brackets where it matters), one process per tree and workload, sandboxed
environment, scratch HOME, bytecode compiled in every tree; CPython 3.12.13, Node v26.13.0, macOS
arm64. Before G9 = 885af931 (pure, its compiled build, Node); the units = 57ed4824; after = this
tree (49754c2e's code) and its compiled build.

| workload | pure: before G9 / units / J97-P | compiled: before G9 / units / J97-P | Node: before G9 / units / J97-P |
|---|---|---|---|
| a report over 20 calls | 0.351 / 0.629 / 0.569 | 0.348 / 0.383 / 0.348 | 0.208 / 0.193 / 0.193 |
| import `bantamkit.mcpreport` alone | 92.5 / 91.5 / 91.0 | 93.8 / 95.5 / 93.2 | 8.6 / 8.9 / 8.9 |
| `--install cursor` | 0.981 / 1.061 / 1.014 | 0.993 / 1.011 / 1.019 | 0.984 / 0.956 / 0.951 |
| hooks install + remove | 1.621 / 1.853 / 1.780 | 1.650 / 1.803 / 1.743 | 1.602 / 1.576 / 1.607 |
| `update`, up to date | 0.163 / 0.177 / 0.178 | 0.165 / 0.172 / 0.173 | 0.144 / 0.142 / 0.141 |
| `update`, available, declined | 0.167 / 0.178 / 0.180 | 0.167 / 0.174 / 0.174 | 0.147 / 0.149 / 0.151 |
| update line, record present | 0.0200 / 0.0226 / 0.0225 | 0.0200 / 0.0216 / 0.0218 | 0.0135 / 0.0138 / 0.0135 |
| update line, record absent | 0.0043 / 0.0050 / 0.0052 | 0.0042 / 0.0052 / 0.0051 | 0.0036 / 0.0038 / 0.0039 |
| import `bantamkit.mcpserver` | 312.0 / 315.5 / 314.5 | 313.9 / 316.8 / 316.5 | - |

- *Inside noise, left alone:* the lone `mcpreport` import (J97-3's 97.0 -> 110.5 does not
  reproduce: 92.5 / 91.5, medians 93.6 / 94.3) and the `mcpserver` import (medians 316-323 in every
  tree). The compiled `--install cursor` row moved 0.993 -> 1.052 in the first measurement and
  0.993 -> 1.011 in this one: within its run-to-run spread. J97-R measured it at 6edb3d10 against
  2ea1bd8e as +0.03-0.04 ms compiled, which this row reads as.
- *The small report, closed compiled, a third closed pure.* Stages (unprofiled, us, before G9 /
  units / J97-P): host log scan 178 / 279 / 266, pairing 16 / 64 / 54, join 32 / 104 / 93, render
  38 / 124 / 83. `escapeAscii` was most of render (2.0 us before G9, 18.2 us at 57ed4824 for one
  78-character path); it now answers a printable-ASCII text by one regex test. `pairCalls` and
  `render` read each record field once and `join` sorts only groups of two or more
  (`tools/ts2py/RULES.md`, *J97-P*). What remains pure (+0.22 ms) is the generated Python's value
  reads: 1,727 `_js_get` calls per report (pairing 459, render 291, the host-line parse 280),
  plus `_js_le` and `_JsSet` adds. The next option is the guarded inline expansion of `_js_get`
  at those sites, an emitter rule J90-P6 and J94-9P declined for its wheel size; the compiled
  build, which most installs run, is already back to before G9.
- *Hooks and install, partly closed.* J97-4's conversion (`_tagged` / `_untagged`, 80,000 /
  79,600 calls per 200 hooks runs) fell to 24,000 / 22,400: the read seam now tags only the
  member the installer reads (`readConfig(path, member, within)`) and holds the rest as
  `json.loads` read it, written back unchanged. Body only, ms (`perf/prof_hooks.py`): hooks
  1.15 before G9, 1.34 at 57ed4824, 1.29 now; install 0.52, 0.58, 0.56. What remains is the
  generated plan over tagged values (`_planned_hooks`, `_without_ours`, `_entry_without_markers`),
  1.6x the `pathlib` parses (4,600 against 2,800 per 200 runs) and the `_hi_level` frame walks
  (gone since J97-X).
  Closing it means a seam that plans the hooks over CPython values, which is moving the plan back
  into hand-written Python: not done. Reported: +0.16 ms pure, +0.09 ms compiled, per install or
  remove.
- *`update` and the update line, reported, not closed.* `update` is 0.011 ms slower pure and
  0.007 ms compiled, once per `--update` (which also asks the package index): two `_su_level`
  walks (0.65 us each, gone since J97-X) and the generated decision. The SessionStart line is 2.5 us slower with a
  record and 0.9 us without, once per session. Not worth a seam or an emitter rule each.
- *Answers:* J97-3's direct calls (13,422 answers over 430 keys) identical on 885af931,
  57ed4824 and this tree; its 36 CLI runs identical on the three Python trees, Node unchanged;
  J97-4's 231 installer runs (and the 5 + 5 path variants) identical on 57ed4824 and this tree
  but for the source text of generated frames in the 20 crash tracebacks (last lines equal), its
  697 direct calls and 1,371 depth cases (3.12.13 and 3.11.15) identical, Python against Node as
  J97-4 recorded; 152 J97-P edge calls (`escape_ascii` on `str` subclasses and non-strings,
  rebound `_read_config` / `_read_hooks` / `_write_config` / `ENTRY` / `config_key`, deep and
  wide members, integers past 2^53) identical on 57ed4824 and this tree; J97-2's 11,408 calls
  and J97-5's 997 answers identical (neither module changed).

### G9: the owner rulings of 2026-12-10 landed (#316 G9, J97-L)

The owner ruled every G9 divergence on 2026-12-10 (`.shiftwork/briefs-job97/RULINGS-2026-12-10.md`,
"ตามคำแนะนำทั้งหมด" to the driver's table). J97-L landed them: each seam that held one runtime's
answer now gives the ruled answer on both, the pins in `tools/conformance/lib/g9_j97.pins.json`
moved from UNRULED to agreeing (or to `ruling:` cases where the ruling keeps a difference), and
every Python answer that moved has a row in `docs/python-1.0.0-migration.md` and an entry in
`CHANGELOG.md` (*Changed (Python)*), every npm answer one in *Changed (npm)*.

**The version compare and the update record (V1-V4, U1-U4, the record's mode, D16).**

| divergence (J97-1) | ruled | what moved |
|---|---|---|
| V1, a part past 2^53 | Python (exact) | Node: `versionKey` reads a `BigInt` (`versionseams.ts`); `99999999999999999999` < `100000000000000000000` |
| V2, a superscript part | Node (ASCII digits) | Python: `vc_version_key` takes a part as a number only when `part.isascii() and part.isdigit()`; `1.²` is text (`1`), not `ValueError` |
| V3, other scripts' digits | Node | Python: the same test; `1.٣` / `1.𝟗` are text (`1`), not `0` |
| V4, text across the BMP | Python (code points) | Node: `compareKeys` orders text by code point (`byCodePoint`, the rule of `pysem.cmpCodepoint`) |
| U1, `NaN` / `Infinity` in the record | Node (unreadable) | Python: `uc_parse_record_text` refuses the three constants through `parse_constant` |
| U2, U+001C-001F / U+0085 padding | Node (kept, so unreadable) | Python: `uc_trim_text` strips one explicit set, the whitespace both `str.strip()` and `trim()` strip |
| U3, U+FEFF padding | Python (kept, so unreadable) | Node: `trimText` strips the same set by code unit |
| U4, a record nested past the limit | neither raises: `unreadable` on both | Python: `RecursionError` is `[False, None]`; both: a record nested deeper than 9,997 levels is unreadable (512 since #316 J103-A3, U7) |
| the record's mode | 0600 on both | Node: `writeFileSync(..., { mode: 0o600 })` |
| D16, the compiled build's JSON budget | accepted, documented; **closed by #316 J103-A3 (U7)** | `docs/install.md`, the README and `runtime-py/README.md` no longer claim the two builds answer every call identically; since J103-A3 the record and the index answer are refused past 512 levels before parsing on both builds, and the three documents say both builds answer the same |

- *The limit (U4), lowered by #316 J103-A3 (U7) to 512 (`PARSE_JSON_DEPTH`), checked before
  the parse on both sides, which closes the window this bullet describes; see *One fixed JSON
  depth*. As it stood:* "Past the limit" needed a number both runtimes can hold: 9,997 levels, the
  depth CPython 3.12's `json` reads before it raises (measured, 9,998 raises), so no record the
  reference read before is refused now. Node's `JSON.parse` has no limit (200,000 levels read);
  it now refuses past 9,997 (`nestedDeeperThan`, after the parse). Python checks the same depth
  first (a bracket count in C, a walk only when there are more brackets than the limit) and also
  catches `RecursionError`, so a caller whose own frames use up CPython's budget earlier (under
  pytest the pure build stops below 9,996), the compiled build (D16) and 3.11 (whose `json`
  recurses against the interpreter's limit) answer `unreadable` where Node still reads. That
  window, 3.11's above all (about 1,000 levels on Python, 9,997 on Node), is not closed: neither
  runtime raises, which is the ruling, and no writer writes such a record.
- *`--update` too.* U2 / U3 were J97-5's two `selfupdate` strips as well (the version in the
  index's answer and the installer's words; `selfupdateseams.ts` named them): both now use
  `trimText` / `uc_trim_text`. Not moved: the index answer's parse (`NaN` in pip's or npm's
  answer, and past CPython's budget, which D16 covers), which no ruling names. (#316 J103-A3, U7:
  the answer is now refused as not JSON past 512 levels before the parse.)
- *Red, before the change.* This lib, its re-recorded pins and the new tests over d40748d7's code:
  `--suite updatecheck` FAIL, 72 of 501 (the 34 specs that moved: their differential case, or
  the side's literal); `test/updatecheck.test.mjs` and `test/selfupdate.test.mjs` 4 of 136
  (V1 / V4, U1 / U4, U2 / U3, the mode); the pytest tests of rows 95-97, 4 of 74.

**The mcp report (M1-M4, P1, the float window) and one restored answer.**

| divergence (J97-1, J97-3) | ruled | what moved |
|---|---|---|
| M1, non-ASCII digits in a duration or stamp | Node | Python: `_MR_TS`, `_MR_CALL_OK`, `_MR_CALL_FAIL` (and the shim's own `_TS`, `_CALL_*`, read when a caller rebinds one) spell `[0-9]` |
| M2, a host-log line nested past the parser's limit | Node (counted) | Python: `mr_loads_or_null` answers `None` for a `RecursionError` too. The event log's line parser (`parse_event_line`, `scan_event_log`) reads through the same seam, so an event-log line nested past the parser is one unreadable record (`event-records-unreadable`) and `--mcp-report` prints its report, where 2ea1bd8e raised `RecursionError` (J97-X, S3; `--suite mcpreport`: `… an event-log line nested 100,000 levels`, `test_mcpreport_seams.py`) |
| M3, CR / U+2028 / U+2029 inside a capture | Node | Python: the three call patterns spell JavaScript's `.` as `[^\n\r\u2028\u2029]` |
| M4, a duration past 2^53 | Python (exact) | Node: `callArm` keeps such a duration as a `BigInt` (`exactMs`; a `number` below 2^53); `p50` compares with `<` and `>` |
| P1, a bucket key over parts holding a NUL | Python (distinct) | Node: `pairKey` is `a`'s length, a NUL, `a` and `b`, injective as the tuple is |
| a float window a direct caller passes | Node (`250`) | Python: `mr_number_text` prints a `float` through `_js_str` |

- *Restored (J97-P's finding 3).* `mcpreport.escape_ascii(5)` answered `''` since J97-3 (the
  generated function); at 885af931 the hand-written loop raised `TypeError: 'int' object is not
  iterable`. The shim hands anything that is not a `str` to that loop (`_escape_ascii_of`), so
  `5`, `None` and `bytes` raise what they raised and a list of characters is escaped as it was
  (measured equal to v0.40.0's module on five inputs). `test_mcpreport_seams.py`
  (`test_escape_ascii_of_a_non_string_answers_as_the_hand_written_loop`), red on d40748d7.
- *Red, before the change.* This lib and its pins over d40748d7's code: `--suite mcpreport` FAIL,
  14 of 102; `test/mcpreport.test.mjs` 2 of 25 (M4, P1); `test_mcpreport_seams.py` 5 of 11.

**The installer (D1-D15, the unknown host, the `TypeError`) and two restored answers.**

| divergence (J97-1, J97-4) | ruled | what moved |
|---|---|---|
| D1, `{"mcpServers": null}` | Node (refuse) | Python: `noServers` answers no; the generated refusal `has a 'mcpServers' that is not an object` |
| D2 / D3, bytes that are not UTF-8 (UTF-16 too) | one refusal | both: `<path> is not UTF-8, so this refuses to touch it` (Python decodes `read_bytes()` strictly, Node a fatal `TextDecoder`); was a `UnicodeDecodeError` traceback / U+FFFD written (`not valid JSON` for UTF-16) |
| D4, a file of U+FEFF only | Python (refuse) | Node: empty only when `bothTrimmed` leaves nothing (the characters `trim()` and `strip()` share) |
| D5, a file of U+001C-U+001F / U+0085 only | Node (refuse) | Python: `strip(_BOTH_SPACE)`, the same set |
| D7, bare CR line ends in a refusal | Node | Python: `read_bytes()`, no newline translation |
| D8, spaces after U+2028 in a 4-space / tab file | Python | Node: `hostJsonText` re-indents line by line at LF, no multiline `^` |
| D9, a user's `null` hook entry | Node (kept) | Python: `keepsEntry` is `trimmed is not None` |
| D10, a `claude` that cannot be run | Python's sentence | Node: spawn EACCES is "not on PATH" |
| D11, a directory that cannot be searched | one "cannot read" refusal | both: the presence test refuses an OS error other than ENOENT / ENOTDIR / EBADF / ELOOP (`stdlib312.path_exists`'s set); the OS text is D14's |
| D12, a file nested past the parsers | one "nested too deeply" refusal | both: `<path> is nested too deeply (more than 988 levels), so this refuses to touch it`, read off the text before parsing; Python walks the non-finite test iteratively and, where `json.dumps` meets the recursion limit, dumps without recursing (`_dumps_flat`); nothing raises the recursion limit (J97-X; `_headroom` is gone), so on 3.11 a file nested 987-988 deep is refused from the command line (row 110) |
| D13, a parent that is a file | one "cannot write" refusal | both: the mkdir inside the write's refusal; the OS text is D14's |
| D14, the OS text in a refusal | each runtime's own (superseded: CPython's `str(OSError)` on both since J103-A2) | Node: `hostinstallseams.ts` restates each refused fs call through `pyOSErrorMessage` (`asPyOSError`), the backup naming the file `shutil.copy2` would; the 8 beds are compared cases, `RULED_D14` is gone (CHANGELOG npm 64) |
| D15, the `command:` line's trailing whitespace | Node | Python: `rstrip` of JavaScript's `\s` |
| an unknown host's quoting | Node | Python: `'<host>'` as given |
| `install(host, None, None)` | Python's sentence stays (superseded by J103-A2: one `TypeError` sentence on both) | both: `install` refuses a command that is not a string or args that are not a list with `ARGS_REFUSAL` after the host check (`hostinstall.ts`; the Python edge raises it as `TypeError`); `_entry_for_listed` is retired; `RULED_ARGS` is gone (CHANGELOG Python 155, npm 65) |
| the compiled `bool` | the shim stays | nothing |

- *988.* The limit is what CPython 3.12.13 read and wrote from the command line at the default
  recursion limit before the ruling (measured by bisection over six shapes: a file 988 levels
  deep, the top-level object counted, was written; 989 crashed, except where the nesting sat
  inside the bantamkit entry or under `hooks` for `--remove-hooks`, written to 992). Node wrote to
  about 1,554 levels and crashed past them. So the only answers that moved that agreed before are
  those 989-992 bands on Python and 989-1,554 on Node, now refused on both; an invalid JSON text
  nested past 988 is refused as nested too deeply, not as invalid. **Owner question:** the limit's
  value (a design the ruling does not give).
- *Restored (J97-P's findings 1 and 2).* A rebound `_read_hooks` is handed the document the
  installer goes on to write, so what it changes is written (the shim's `_read_hooks` bridge
  tags the document back after the call); a rebound `_read_config`'s answer is tagged by the
  shim's `_tag`, which carries a `set`, `tuple` or `bytes` as it is, so `json.dumps` meets it as
  at 885af931 (`Object of type set is not JSON serializable`; a `tuple` written as a list; a
  `set` server table refused as not an object). Measured equal to 885af931 on nine rebound
  answers; `test_hostinstall_seams.py`, red on d40748d7.
- *`this_command` from a virtual environment.* It resolved `sys.executable`, the venv's link, to
  the base interpreter, which cannot import bantamkit: a scratch venv over d40748d7 recorded
  `<base>/python3.12 -m bantamkit.mcpserver`, and that line exits with `No module named
  'bantamkit'`. Inside a venv (`sys.prefix != sys.base_prefix`) it now answers
  `os.path.abspath(sys.executable)`; outside one, and the console-script arm, as before. Node's
  `thisCommand` answers `process.execPath`, which Node resolves itself, and its own `cli.js`;
  Node has no environment for a link to find.
- *Red, before the change.* This lib, its pins and reference over d40748d7's code: `--suite
  install` FAIL, 67 of 452; `test/hostinstall.test.mjs` 6 of 142; `test_hostinstall_seams.py` 23 of
  33.

**Measured (J97-L; CPython 3.12.13, Node v26.13.0, macOS arm64), d40748d7 against this tree, each
runtime against itself.** The earlier units' sweep scripts were gone from scratch, so these are
new sweeps over the same surfaces, not reruns of J97-2-J97-5's counts:
- *The installer from the command line:* 60 seeds (whitespace-only files, BOMs, bare CR, the
  indents, U+2028 in strings and keys, four kinds of bytes that are not UTF-8, nestings 900-20,000,
  null tables and hook entries, a directory of mode 000, a parent that is a file, a read-only
  directory) under `--install cursor`, `--install copilot`, `--install cursor --force`,
  `--install-hooks --yes` and `--remove-hooks --yes`: 600 runs per tree and runtime, 2,400 in
  all, the Python launcher and the tree path masked in the bytes. 174 of 1,200 pairs differ, every
  one a ruled row (D1, D2/D3, D4, D5, D7, D8, D9, D11, D12, D13); no file is written differently on
  any other seed.
- *Direct calls:* `compare_versions` over 3,481 pairs, `update_status` over 642 records,
  the index answer, the installer's words, `parse_host_line` / `parse_event_line` over 451 lines,
  `parse_timestamp`, `escape_ascii`: 5,091 Python and 5,087 Node calls per tree; 698 and 109
  differ, all V1-V4, U1-U4, M1-M4 or the restored `escape_ascii`. `hostinstall` directly
  (`config_key`, `entry_for`, `install` over hosts, commands, args, seeds and `--force`,
  `hook_command`, `_is_ours`, `_without_ours`): 1,786 Python calls; 626 differ, 360 the unknown
  host's quoting and 266 the D15 line, no file's bytes. `update(...)` with stub seams (no
  installer runs): 336 calls, 90 differ, all U2 or V2/V3.

Timings, interleaved, best of 7, one process per tree and workload, ms (pure Python, bytecode
compiled in both trees; sandboxed HOME):

| workload | Python before | Python after | Node before | Node after |
|---|---|---|---|---|
| `compare_versions`, 3,481 pairs | 1.94 | 1.91 | 0.72 | 0.98 |
| `update_status`, 96 records | 2.04 | 2.10 | 1.33 | 1.45 |
| `parse_host_line`, 4,500 lines | 10.68 | 7.86 | 4.15 | 4.06 |
| `install` over a 200-server config, 10 times | 15.16 | 15.98 | 15.19 | 18.02 |
| `install_hooks` over 50 foreign hooks, 5 times | 6.41 | 6.32 | 4.59 | 4.75 |

Reported, not closed: Node's `install` costs 0.28 ms more a call on a 40 KB config (the strict
decode, the shared trim and the depth scan read the whole text), Node's version comparison 0.07
us more a pair (the `BigInt` key). The compiled build was not timed.

### G9: the review's findings fixed (#316 G9, J97-X)

J97-R reviewed `feat/316-g9` at 6edb3d10 (`.shiftwork/briefs-job97/J97-X.md` lists its findings).
J97-X fixed them, one commit each.

**S1, no G9 call moves the recursion limit.** `_hi_level`, `_su_level` and `_headroom`'s raise are
gone; *G9 as it stands* (*Depth*, under J97-4 and J97-5) says what holds D12's 988 without them and
which three narrow bands moved from an answer to a refusal (a driver decision the owner may revisit;
migration row 110). `grep setrecursionlimit` over the shims, the adapters and `_generated/` finds
nothing.

**S2, `importlib.reload` of a shim answers as a fresh import.** A shim hands a name a caller rebinds
on it to its generated module (`_resync`), and a reload re-ran the shim against that same module, so
it captured the rebound values and the bridges back into itself: `hostinstall` answered every call
with `RecursionError` after a plain reload (its first call had bridged `entry_for`), and
`selfupdate`, `updatecheck`, `mcpreport` and the G8 `docread` and `repomap` did after a rebinding,
keeping the rebound constants (`UPDATE_NEVER`, `PROGRAM`, `DEFAULT_WINDOW_MS`, `MIN_REFERENCE_LENGTH`)
besides. Each of the six now keeps the generated module's names as first imported on that module
(`__bantamkit_generated__`) and puts them back before it captures any. The G7 `hookadapter` binds
nothing of its generated module at import and answered after a reload already.
`test_shim_reload.py` (12 cases, each in its own interpreter; 7 red at 6edb3d10).

**S3, the deep event-log line.** M2's seam (`mr_loads_or_null`) also reads the event log, so its
ruling covers an event-log line nested past the parser: `parse_event_line` answers `None`,
`scan_event_log` counts the line unreadable and `--mcp-report` prints its report, on both runtimes,
where 2ea1bd8e raised `RecursionError` (a traceback, exit 1). Named in the M2 row above, migration
row 99 and CHANGELOG entry 99; pinned by a new `--suite mcpreport` bed (its pins on both sides; the
22 recorded before are byte-identical) and `test_mcpreport_seams.py`.

**S4, the `--update` network gate sees the decision.** `test_selfupdate.py`'s gate walked
`selfupdate.py` only, and since J97-5 everything after the index answered is the generated
`update_decide` over the `su_*` seams: a `urllib` call planted in `update_decide` or in the
`su_record_update` / `su_article` halves passed 142 tests (J97-R). The new gate walks
`_generated/selfupdatecore.py` (which may import only the ts2py runtime, the adapter module and the
generated comparator) and the Python half of every seam it imports, as `test_updatecheck.py` walks
`uc_*`, for a network module imported or named at any level, or a module reached by name
(`__import__`, `import_module`). Red on each of the three plants, on a scratch copy and in the test
itself.

**Tests that could not fail (J97-R note 3).**
- *U4 on Python, by its three parts* (`test_updatecheck.py::test_u4_*`): the prescan (a record
  nested 9,998 levels is `unreadable` and the parser is never called; the parser is replaced by one
  that would read it), the handler (a parser raising `RecursionError` is `unreadable`) and the limit
  (the parser runs at the caller's limit, and it is the same afterwards). Each goes red under its
  own mutation of `uc_parse_record_text` (the prescan removed, `RecursionError` dropped from the
  handler, the limit raised around the parse) on CPython 3.11, 3.12, 3.13 and 3.14; the U4 test
  before could not see the first two on 3.12, nor any on 3.11-3.13.
- *The record's mode*: `test_selfupdate_seams.py::test_the_record_is_written_0600_less_the_umask`
  (0600 under 022, 077 and 000, 0400 under 0277; red when the write lets the umask's 0644
  through). Node's test said "0600 whatever the umask", which is not so on either runtime (a umask
  that clears an owner bit clears it: 0400 under 0277); it now says so and tests the four.
- *Conformance cases* (`tools/conformance/lib/g9_j97.mjs`, 20 new pins; the earlier pins are
  byte-identical): P1 as four `pairKey[...] is pairKey[...]` cases of `--suite mcpreport` (the
  seam asked directly: a host-log tool or session cannot hold a NUL, so the command line cannot
  reach it); the float window as six `build_report window ...` cases (`250`, `2.5`, `1e21`, `-0`,
  `NaN`, `Infinity`); the record's mode as three `recordUpdate mode under umask ...` cases of
  `--suite updatecheck` (POSIX only); U2 / U3 in `--update` as six `update/index .../installer
  printed ...` cases (the command each runtime names masked); the `this_command` venv branch as
  `--suite install`'s `this_command() from the harness interpreter` (each side classified against
  its own interpreter and entry). Each goes red under its mutation, run on a scratch copy of the
  tree: Node's `pairKey` joined on a NUL (4 failures), Python's float window printed by `repr` (8),
  `this_command` resolving the venv's link (2), Node's record written without `mode` (2), Node's
  index version `trim()`med (2).

**Perf, the depth scan.** `_nested_deeper_than` (D12's prescan in `_read_config`) walked every
character of a config with more than 988 brackets in a Python loop. It is now one C-level pass a
step: a text with an escaped quote loses its strings to one regex, the bytes are cut to quotes and
brackets (`bytes.translate`), `""` is dropped, a quote then remains only around a string holding a
bracket and what it holds goes (`split`), and the depth is the running sum of the bracket steps
(`itertools.accumulate` over a signed `array`). Exact against the walk on 1,000,180 fuzzed cases
on CPython 3.11, 3.12, 3.13 and 3.14 and in `test_hostinstall_seams.py` (red under each of three
mutations of the scan). `_read_config` / a no-op `install("cursor", …)`, pure build, CPython
3.12.13, best of 300 (30 KB) and 30 (764 KB) calls, ms:

| config | 2ea1bd8e (no scan) | 58af1d1f (the walk) | J97-X |
|---|---|---|---|
| 35 KB, 1,502 brackets | 0.358 / 0.365 | 1.552 / 1.587 | 0.570 / 0.613 |
| 766 KB, 12,452 brackets | 5.449 / 5.534 | 27.446 / 28.207 | 8.611 / 8.872 |

The scan alone is 1.68 ms of the 766 KB read (`json.loads` of it: 1.82). A config with at most 988
brackets is answered by the bracket count, as before. `updatecheck`'s U4 prescan
(`_uc_nested_deeper_than`) reads records, a few hundred bytes, and is unchanged.

**S6, the G9 pins off macOS.** `g9_j97.mjs` seeded `copilot` and `claude-desktop` under
`Library/Application Support` and its pins spelled that path, so `--suite install` failed on the
ubuntu runner (CI runs ubuntu and windows only). The seeds now go where `host_config_path` /
`configPath` write on the platform the harness runs on (`Library/Application Support`, `.config`,
`AppData/Roaming` under the sandbox's `APPDATA`), the masks spell that directory `<CONFIG>`, its
ancestors are left out of a snapshot and a snapshot's names are in code-point order; re-recorded,
24 pins changed and every change is that spelling (no pin added or removed). Measured on macOS, and
on macOS with the platform faked to Linux (Node's `process.platform`, Python's `platform.system()`,
in the harness and in every process it starts): `--suite install` 455, `mcpreport` 135,
`updatecheck` 528 cases, 0 failures; the pins before this change fail 48 cases there.
`test_shim_rebinds_hostinstall.py` runs off macOS too: on Linux its answers are read back in the
record's spelling of the two config paths and held to the same record (3 passed with the platform
faked to Linux; skipped on Windows only).
- *Withheld on win32* (`process.platform === 'win32'`, each with a note, as `hooks_j95.mjs` and
  `repomap_j96.mjs` withhold theirs): the 123 `--suite install` and 23 `--suite mcpreport`
  command-line specs (each runtime runs under `#!/bin/sh` stubs on a `:`-joined PATH, and the beds
  seed POSIX modes and symlinks and reopen them with `/bin/chmod`), the 4 direct `install(...)`
  calls that write a file (the answer names the path), and the 3 `recordUpdate mode` specs (a
  umask). What runs there: the 5 other direct `install` calls and `this_command`, the 10 direct
  `mcpreport` specs and the 106 other `updatecheck` specs (measured with the platform faked to
  win32 and `TEMP` set: 71, 66 and 517 cases, 0 failures).
- *Unmeasured:* a real Linux or Windows run of these suites (the fake moves only the two platform
  reads; a real Linux `realpath`, a real Windows path, `\`, `APPDATA` and file modes are not
  exercised here).

**S7, the direct calls answer as at 2ea1bd8e outside the generated subset.** No ruling moved these,
so each is the base answer again, at the shim edge (`test_hostinstall_seams.py`,
`test_mcpreport_seams.py`; 23 of the new cases red at 6edb3d10):
- `hostinstall.install` of an unknown host that is not a string spells it by `repr` (`hi_quoted`):
  `('a',)`, `b'cursor'`, a set or a complex raised a ts2py `TypeError`, and `None` / `['cursor']`
  read `'null'` / `'cursor'`. The ruled quoting holds for a string only (CHANGELOG 108, row 108).
- `has_bantamkit_hooks(str)` of a file that exists raises the hand-written `AttributeError` naming
  `read_text` again (D7's bytes read named `read_bytes`).
- `mcpreport.join` and `_candidates` hand what the generated join does not read as the hand-written
  one did to that code, kept as `_join_as_written` / `_candidates_as_written`: a timestamp that is
  not an `int` or a `float` (`None`, `'5'`: the `<=` `TypeError`), a tool that is not a `str`
  (`True` matches `1`, a list matches an equal list, an always-equal object makes an ambiguous
  group), events or calls that are not a `list` or a `tuple` (a generator: the `len()` /
  subscript `TypeError`), a window that is not an `int` or a `float` (`True` is 1). Plain inputs
  take the generated join as before; the check is one pass over the inputs, and the command line
  does not reach it (`build_report` hands the generated join its own records).
- `build_report` with a window that is not an `int` or a `float` takes the hand-written steps:
  `None` prints `window-ms: None` (the generated `?? 250` printed 250), a `float` subclass prints
  as Python prints it. The ruled float window (`250`, row 100) is a `float`'s.
- `_lines_or_none` of a non-list tests its truth (`None` is `['(none)']`).
- `delattr` of a shim name, then a report: the hand-written `NameError` where the report reaches
  the name (`_resync` deletes a deleted constant from the generated module and bridges a deleted
  function); it raised `KeyError` from `_resync`. Not on the compiled build for a deleted
  constant the generated code reaches (`HOST_LOG_DIRNAME`): mypyc's module-global read raises
  `KeyError: 'HOST_LOG_DIRNAME'` there (measured at 9b5d2c3f; pinned as a strict `xfail` on the
  compiled build). Open for the owner; a deleted function is bridged and raises `NameError` on both.
- Node's `p50` orders by `a - b` again unless a `BigInt` is one side (M4), so `['b', 'a', 'c']`
  answers `'a'` as at 2ea1bd8e (`test/mcpreport.test.mjs`).

## Concurrency

Measured, not assumed: 12 pipelined saves all land in order; a recall behind a save **sees**
the save in Node and does **not** in Python; two processes over 8 trials × 15 saves gave 0
disagreements.

One hazard existed and was **not** a port defect: concurrent same-unit `clock_out` lost a
history entry, 10/10 on Node **and** 10/10 on CPython — reproduced, not introduced, and
job65 (#116) measured the wider shape, two DIFFERENT units of one wave losing 10 of 20 `ok`
answers. Closed on both sides at once: `clock_out` holds `<checkpoint>.lock` (O_EXCL, one
protocol in both runtimes, so a Python writer and a Node writer serialise against each
other) and writes through a per-writer temp name. The `shiftwork` suite's `concurrency/`
cases pin the lock refusal and the old temp name's sibling surviving, per side.

**#351 (J101-1): the lock made durable.** The lock above was judged by its mtime alone, taken
over with an unguarded unlink, released unconditionally and never refreshed. It now holds
`<pid>\n<host>\n<16 hex>\n`; a waiter takes it over at once when it names this host and
`kill(pid, 0)` answers ESRCH, otherwise only past the stale window (a 0.40.x `<pid>\n` lock whose
pid is alive here: ten windows); one waiter at a time steals, under `<lock>.steal` (O_EXCL),
after re-reading the lock's stamp and bytes; the holder refreshes the mtime every third of the
window from a thread (`runtime-ts/src/lockhost.ts`, an adapter module like `retentionfs.ts`: a
worker thread started with `execArgv: []` on Node, a daemon `threading.Thread` in the adapter),
fences the rename on its own bytes still being in the lock, removes the lock only if it is still
its own, and sweeps a killed writer's `<checkpoint>.<pid>.<8 hex>.tmp`. "Provably dead" is POSIX
only: the lock must name this host (`os.hostname()` / `socket.gethostname()`), so a lock written
on another host (NFS) is judged by age; a pid reused by another process reads as alive and is
judged by age, since a live holder keeps its own lock young; Windows never asks (CPython's
`os.kill` would terminate the process), so there the lock is judged by age alone (unmeasured on
Windows). A lock with no pid, pid 0 or garbage is judged by age (J101-X: an empty lock still
is; a non-empty one that is not a lock being written is refused and kept, below).

`lib/shiftwork_j101.mjs` (`--suite shiftwork`, POSIX) runs 8, 16 and 40 Python and Node processes
clocking out one unit each at one instant, a herd of 8 on a dead holder's lock with the race
windows widened (each waiter sleeps 20 + 6i ms before an unlink, 30 ms before its rename), a
holder SIGKILLed between its temp and its rename, and a holder sleeping three stale windows in its
rename, the window shortened to 600 ms through the seam (`lockStaleMs`, `LOCK_STALE_MS`). On
2ea1bd8e the herd lost 6 of 8 updates, each slow holder 8 of 8, and each killed holder left its
temp; now none. The compatibility matrix against v0.40.0 (both runtimes, its stale window set to
600 ms in a scratch copy, 3 rounds of each pairing, J101-1): 1.0 and 0.40.x writers contending
(16 processes, Python, Node and both mixed), a slow 0.40.x holder with 1.0 waiters, a slow 1.0
holder with 0.40.x waiters, and a killed holder of either version lost no update, left nothing
and did not deadlock (a 1.0 waiter refuses after 5 s and its caller retries). One pairing loses:
a herd on a DEAD holder's lock with 0.40.x waiters in it and the windows widened lost 1 to 4 of
8 updates per round (1.0 writers' among them), because a 0.40.x waiter unlinks whatever lock is
at the path once it has judged the dead one stale, including a 1.0 holder's taken since, after
that holder's fence; 0.40.x alone lost 6 of 8. Unwidened, 6 rounds each of the mixed, 0.40.x-only
and 1.0-only herd lost none. It needs a dead holder and a 0.40.x waiter, and ends when no 0.40.x
process writes the checkpoint.

Cost (macOS arm64, 200 clock-ins and clock-outs on a 200-unit checkpoint, median, 5 interleaved
rounds, 2ea1bd8e then this tree): pure Python `clock_out` 40.2-41.2 ms before, 39.6-42.9 ms
after; `clock_in` unchanged (about 21 ms). Node `clockOut` 3.9-4.3 ms before, 11.4-11.8 ms after;
`clockIn` unchanged (about 2 ms). The difference is the two fsyncs: Node's `fsyncSync` costs
4.0-4.6 ms a call here and Python's `os.fsync` 0.022 ms, because libuv issues `F_FULLFSYNC` on
macOS (the drive's cache flushed) and CPython plain `fsync(2)` (the kernel's buffers only). The
same holds for the house pattern in `retentionfs.ts`. Linux and Windows unmeasured.

**#351 (J101-X): the review's findings (J101-R) closed.** Was (J101-1, above): a live holder on
this host past one window was taken by age, the fence was claimed to lose no update, Python's
fsync was plain `fsync(2)`, a lock with garbage was judged by age, a lock write that failed went
on unlocked, `..` locked outside the working directory and `draft` was not fenced. Now:
- *A holder frozen after its fence* (BLOCKER 1: SIGSTOP between `stillHeld` and the rename lost
  7 of 8 updates in J101-R's probe, every pairing). A lock naming this host whose pid is alive is
  stale only past `LOCK_LIVE_CAP_WINDOWS` (10) windows. The cap is for a pid that died and was
  reused before a waiter asked; ten because a holder taken past it stopped refreshing at least
  `10 - 1/3` windows earlier, so its temp is older than one window when the taker sweeps (any cap
  above 4/3 of a window gives that), and it is the window 0.40.x's live holders already get. A
  holder that wakes after that finds its temp gone and answers the lock-lost sentence (no longer
  `[Errno 2] No such file or directory: '<checkpoint>'`). Measured with J101-R's probe
  (`stop_run.py`, window 600 ms, 3 rounds of the 4 pairings): 0 of 12 lost with a 3-window pause
  (the waiter answers the locked sentence), 0 of 12 lost with a 12-window pause at a 400 ms
  window (the waiter takes the lock after 10 windows, the holder answers lock lost); 1d62ab44
  lost 7 of 8. Across hosts the fence stays check-then-act: a holder frozen there past one window
  can still overwrite (`docs/shiftwork.md`, *Known limits*); so the claim is now "no update is
  lost among writers on one host", not "no update is lost".
- *fsync* (item 2): every Python fsync goes through `_uv_fsync` in the adapters, libuv's
  `uv__fs_fsync` (darwin: `F_FULLFSYNC`, then `F_BARRIERFSYNC`, then `fsync(2)`; elsewhere
  `fsync(2)`; Windows' `os.fsync` is `FlushFileBuffers`, libuv's call): `fsync_sync`, the
  retention archive and its directory, the checkpoint temp and its directory. One call costs
  3.91 ms on Python and 3.88 ms on Node here (0.03 ms before); `clock_out` 38.9 -> 47.6 ms pure.
- *A user's `<name>.lock`* (item 3): a lock whose text is neither empty nor a prefix of the 0.40 /
  1.0 format is refused at once and kept (`checkpoint lock is a file no clock-out wrote, nothing
  written: <lock>`), where garbage was judged by age and deleted past 30 s.
- *`draft` to `cp.json/`* (item 4): the resolved path is tested too (`already exists`).
- *Lock write fails* (item 5): refused, `checkpoint lock unwritable, nothing written: <lock>`. A
  full HFS+ volume refuses the lock's create itself, so the ENOSPC and immutable-checkpoint
  sentences are unchanged (measured on both runtimes at 1d62ab44 and after).
- *`..` and directories* (item 6): refused before the lock with the read's own sentence.
- *`draft`* (item 7): fenced before its checkpoint's rename.
The 0.40.x matrix re-run on this tree (J101-1's `compat.mjs`, v0.40.0 both runtimes, 3 rounds,
window 600 ms): every contending, slow-holder and killed-holder pairing lost 0 and left nothing;
the widened herd on a dead lock lost 3, 1, 1 of 8 with 0.40.x waiters in it (0 with 1.0 only; 6, 6,
6 with 0.40.x only); a slow 0.40.x holder with 0.40.x waiters lost 8 of 8, as 0.40.0 always did.
The mixed residual is the one J101-1 documented above, accepted as the owner question 4 of J101-R
put it (0.40.x alone loses more); the 8 / 16 / 40 mixed stress in `--suite shiftwork` lost 0.
Python CHANGELOG 127-133, npm 57-59 and 300-302; migration rows 127-133.

## The published export surface, and the one break in it

`runtime-ts/src/index.ts:161–170` re-exports `clockIn`, `clockOut`, `HISTORY_RING_SIZE`,
`SCHEMA_NAME`, `status`, `TERMINAL_UNIT_STATUS` and `timestamp` from `./shiftwork.js`, plus the
type `ClockOptions`; `runtime-ts/package.json:29–30` points `main` and `types` at
`./dist/index.js` and `./dist/index.d.ts`. So those names are the npm package's **public API**,
not internals — `import { clockIn } from 'bantamkit-mcp'` is a supported call, and its arity is
part of what the package publishes. Nothing else in this repository says so, which is how the
next paragraph happened.

**Two seams that did not meet (#176, job67 J67-3).** Both are Node-only module surfaces — the
Python package publishes no `parseFactText`/`formatFact` and no `PyValue` — so neither is a
divergence and neither has a row above. `formatFact` now also accepts `parseFactText`'s
`{meta, body}` and maps it the way `_facts` builds a `Fact` (`name`/`description`/`type`
required and named when absent, `links` = `list(meta.get("links") or [])`); `codec.mjs` pins
`formatFact(parseFactText(x))` against the reference's `reemit` bytes for every x the port reads
(`#176 per side: …`). `validate` and `iterErrors` refuse a value that is not a tagged `PyValue`
with `<the instance|the schema> must be a PyValue — convert a plain JS value with fromJs() — got
<a plain JS object|a JS array|…>`, where `{a: 1}` used to be answered `got undefined`. Pinned in
`runtime-ts/test/codec.test.mjs`.

**`clockIn` changed arity in job60 and nobody outside this repository was told.** The unit id
went in as the **second positional parameter**, ahead of the options object:

```ts
// before — runtime-ts/src/shiftwork.ts:335 at 1e07fbb^
export function clockIn(checkpoint: string, options: ClockOptions = {}): PyValue
// after  — runtime-ts/src/shiftwork.ts:420, today
export function clockIn(checkpoint: string, unitId: string | null = null, options: ClockOptions = {}): PyValue
```

A caller who wrote `clockIn(path, { now })` now hands the options object to the slot a unit id
occupies. TypeScript stops that at the type. Plain JavaScript does not stop it at all: the
object is read as the id, the call asks for a unit named `[object Object]`, and `now` is
silently dropped — a wrong answer, not an error.

That break is **measured, not predicted**, because this repository walked into it. The
conformance suite's own call site was exactly that shape, and `--suite shiftwork` went
`FAIL 1558 cases, 201 failures` → `PASS 1558 cases, 0 failures` on the arity fix alone
(commit `efb4413`, whose message carries both lines). The fixed call site reads
`shiftwork.clockIn(target, call.unit_id ?? null, { now: clock.now })`, in
`tools/conformance/suites/shiftwork.mjs`.

**What a caller must do.** Put the id — or `null` — in the second slot:
`clockIn(path, null, { now })` for the old default-path call, `clockIn(path, 'U3')` to brief a
named ready unit. `clockOut` is untouched: the same seven parameters in the same order
(`runtime-ts/src/shiftwork.ts:730–738`). `runtime-ts/package.json:3` reads `0.35.3` in the tree;
this section is the declaration for whichever published version first carries job60.

**This is not a divergence, and job60 added no row above.** `runtime-py` grew the same parameter
in the same job — `def clock_in(checkpoint: str, unit_id: str | None = None)` at
`runtime-py/src/bantamkit/shiftwork.py:289` (commit `3023f89`) — but there it was **appended**
to `def clock_in(checkpoint: str)` and displaced nothing, because the Python function has no
trailing options argument: `ClockOptions` is a Node-only seam carrying `now`
(`runtime-ts/src/shiftwork.ts:237–240`). Same behaviour, same `unit_id` tool input, same refusal
sentences on both sides. The Node call surface broke only because it is the one with a parameter
standing behind `unitId`.

## job103 D: the G11 decision table (J103-D1)

J99-1 (commit 1478397e, carried onto main as 817c95ec) pinned 114 UNRULED divergences of `client`,
`contract`, `assets` and `experiment` in 27 families (`FAMILIES` in
`tools/conformance/lib/g11_j99.mjs`, pins in `g11_j99.pins.json`). This table re-derives each family
under the single-source definition of 2026-12-11: the runtimes answer the same; the only difference
kept is one the language or the platform forces. **The directions are the planner's derivation
(J103-1/J103-2, PLAN.md Q10), accepted by the owner as Q10 on 2026-12-11**; L3 and L7, left open by
the planner, are decided here. No answer moves in J103-D1: every pin stands until its landing unit
flips it to an enforced case.

Both present answers were measured by J103-D1 on main 5dd8f340 (pure Python from the worktree's
`.venv`, CPython 3.12.13; Node v26.13.0 from `runtime-ts/dist`), with the inputs the J99-1 specs give.
The suites read `validate` 8812 cases, 135 ruled-different, 0 failures and `llm-client` 267 cases,
32 ruled-different, 0 failures, the counts J99-1 measured on 58396529: no pin moved.

**Forced, family by family: none of the 27 as a whole.** The forced parts inside them are named in
the rows: the return TYPE of `assets_root()` (`pathlib.Path` against a string, ruled Q3b: JS has no
path type, the string values are equal), the compressed bytes of a gzip body (ruled R4-gzip: zlib
builds differ, the decompressed content is the answer), each HTTP library's header-line order and
case and its own `Host` / `Content-Length` lines (the transport is a per-runtime adapter under R1;
the values are equal), and the OS's or the HTTP library's words in a transport-failure tail (already
masked by the suite; one sentence is F13, J103-G2).

| family | specs | input (one of them) | Python today (measured) | Node today (measured) | forced? | direction | sentence(s) both print (draft; the landing unit finalises) | lands in |
|---|---|---|---|---|---|---|---|---|
| C1 | 16 | a pack `contracts/default.yaml` led by a UTF-8 BOM; or `extra: \|` block scalar, `'it''s'`, `{a: 1}`, `&x`/`*x`, `5`, `~`, `yes`, `2026-12-11`, a quoted key, a value over two lines, `name: null` | reads it (`yaml.safe_load`): the 47 keys; `extra` = `"a block\n"`, `{'a': 1}`, `5`, `None`, `True`, a date | `ContractParseError`, e.g. `line 1 is not a root "key: value" entry, which is outside this reader`; `line 91 opens a block scalar or an empty value, which is outside this reader`; `line 91 is a plain scalar resolving to tag:yaml.org,2002:int, and every contract value is a string; that is outside this reader` | no | **Python moves** to Node's subset reader, generated (as R5 moved fact files to the generated reader) | Node's present `ContractParseError` sentences, unchanged | J103-D4: **landed** (Python moved; refused on both with the generated reader; see *J103-D4* below) |
| C2 | 6 | a second document; `extra: "v" x`; `extra:"v"`; `"\q"`; `"\x4"`; an indented first key | PyYAML's `ComposerError` / `ParserError` / `ScannerError`, multi-line (`expected a single document in the stream\n  in "<unicode string>", line 1, column 1: ...`) | `ContractParseError`, one line: `line 91 uses a tag, an anchor, an alias or a second document, which is outside this reader`; `line 91 has an unknown escape \q, which is outside this reader`; `line 91 has a malformed \x escape, which is outside this reader` | no | **Python moves** to Node's class and sentence | Node's present sentences | J103-D4: **landed** (Python moved to `ContractParseError`, one line) |
| C3 | 3 | `extra: a: b`; `extra:<TAB>"v"`; `extra: a<U+2028>b` (plain) | `ScannerError` (`mapping values are not allowed here ...`; `found character '\t' that cannot start any token ...`; `could not find expected ':'` at line 92) | reads them: `extra` = `"a: b"`, `"v"`, `"a b"` | no | **Node moves**: refuse, as a `ContractParseError` | `line 91 has ': ' inside a plain value, which is outside this reader`; `line 91 has a tab after the colon, which is outside this reader`; `line 91 holds U+2028, a YAML line break, inside a value, which is outside this reader` | J103-D4: **landed** (Node moved; the family refused as YAML refuses it, finalised sentences in *J103-D4* below) |
| C4 | 2 | a `yes: "a yes key"` line; `extra: "a<U+0085>b"` | key `True` (YAML 1.1 bool); U+0085 folded to a space (`"a b"`) | key `"yes"`; U+0085 kept (`"a\u0085b"`) | no | **Python moves** to Node (a key is its text; a line breaks only at `\n`) | none (no refusal) | J103-D4: **landed** (Python moved) |
| C5 | 3 | an empty file; a comment-only file; `- a\n- b\n` | empty and comment-only: `TypeError: argument of type 'NoneType' is not iterable`; sequence: `BantamError: contract 'default' missing key(s): schema_instruction, ...` | empty and comment-only: `BantamError: contract 'default' missing key(s): schema_instruction, ...`; sequence: `ContractParseError: line 1 is not a root "key: value" entry, which is outside this reader` | no | **Python moves**: no crash; the missing-keys sentence for an empty document, Node's refusal for a non-mapping. Measured: Node already answers both, so only Python moves (PLAN.md's D4 row says "both") | Node's present sentences | J103-D4: **landed** (Python moved; Node unchanged on these three, moved for a BOM-led comment and a no-break-space line) |
| C6 | 10 | `parse_error` templates `got {0}`, `{}`, `{detail.x}`, `{detail[0]}`, `{detail!r}`, `{detail:>12}`, `got } {detail}`, `{detail} {`, `{nope}`, `{ detail }`; detail `D` | `str.format`: `IndexError`, `AttributeError`, `KeyError`, `ValueError: Single '}' encountered in format string`, or a rendering (`got D`, `got 'D'`, `got            D`) | `pyFormat`: `BantamError: contract template wants field '0'` (and `''`, `'detail.x'`, ...); `got } D` for a lone `}`; `BantamError: unmatched '{' in contract template` | no | **both move**: `{name}` fields only (Python moves to Node) and a lone brace refused (Node moves for a lone `}`), one `BantamError` | `contract template wants field '<field>'`; `unmatched '{' in contract template`; NEW: `unmatched '}' in contract template` | J103-D5: **landed** (both moved: `contract template '<key>' wants field '<text>'`, `... has an unmatched '{'` / `'}'`; see *J103-D5* below) |
| C7 | 13 | `document_error(null)`, `tool_failed('t', true)`, `parse_error_message(['a', 1])`, `{a: 1}`, a boolean omission count | `str()`: `error: None`, `True`, `['a', 1]`, `{'a': 1}`, `True embedded file(s)` | `String()`: `error: null`, `true`, `a,1`, `[object Object]`, `true embedded file(s)` | no | **Node moves** to Python's `str()` spelling, through one `str()` helper in the TS | none (no refusal) | J103-D5: **landed** (Node moved to `str()` through the `pyStr` seam; see *J103-D5* below) |
| C8 | 9 | an unread-page omission with `show_ops: 'x'` / `null`; omissions without `size`, `where`, `what`, `subject`; a part without `rows`; `document_page(..., 'nope')`; a part name `1` | raises: `ValueError: invalid literal for int() with base 10: 'x'`; `TypeError: int() argument must be ... not 'NoneType'`; `KeyError: 'size'` (`'where'`, `'what'`, `'subject'`, `'rows'`, `'nope'`); `TypeError: sequence item 1: expected str instance, int found` | defaults or prints: `ran NaN text-showing operator(s)`, `0 bytes`, `column(s) : `, `2 brand-new ()`, `a, 1, `; `BantamError: contract template wants field 'subject'`; `TypeError: Cannot read properties of undefined (reading 'length')`; `BantamError: contract missing key: nope` | no | **Node moves** to Python's raise where it defaults or prints NaN; **Python moves** to Node's `BantamError` for an unknown contract key (`document_page` next key) | Python's present sentences under the builtin names (`KeyError: 'size'`, ...); `contract missing key: nope` | J103-D5: **landed** (Node moved to Python's raise; Python moved for the unknown contract key only, `contract missing key: <key>`; see *J103-D5* below) |
| C9 | 2 | `extract_json` / `schema_error` over `[` x 100,000 then `]` x 100,000 | `RecursionError: maximum recursion depth exceeded while decoding a JSON array from a unicode string` | `RangeError: Maximum call stack size exceeded` | no | **both move**: one "nested too deeply" refusal, read off the text before parsing, at J103-A3's fixed limit (G9 D12 style) | `the model output is nested too deeply (more than <A3's limit> levels)` | J103-DM: **landed** (J103-AY's `output is nested too deeply (more than 512 levels), so this refuses to read it`, `ValueError` on both, carried into the generated `contract.ts`; the 2 pins are enforced equalities; see *J103-DM* below) |
| C10 | 1 | `extract_json('')` | `ValueError: no JSON object found in output` | `PyValueError: no JSON object found in output` | no (a JS error's `name` is a value) | **Node moves** to the builtin name `ValueError`. Caution for D4: `PyValueError` is shared across pyjson's callers; rename only what this path shows, and sweep | the present sentence, class `ValueError` | J103-D4: NOT landed (not on the loader's path); J103-D6: **landed** (Node moved: `PyBuiltinValueError`, named `ValueError`, a `PyValueError` subclass; see *J103-D6* below) |
| A1 | 2 | `BANTAMKIT_ASSETS=/x//y/`; `/x/y/.` | `/x/y` (pathlib-normalised `Path`) | `/x//y/`, `/x/y/.` (verbatim string) | the TYPE only (Q3b: Python keeps `Path`, Node a string; recorded language difference) | **Node moves** to Python's normalised VALUE | none | J103-D3: **landed** (Node answers Python's value; the type ruled Q3b; see *J103-D3* below); an override of exactly `//`: J103-D8 **landed** (Node answers `//`, was `/`; see *J103-D8* below) |
| A2 | 2 | `load_tool('nameless')` (no `name`); `load_tool('list')` (`[1, 2]`) | `KeyError: 'name'`; `TypeError: list indices must be integers or slices, not str` | a Tool with `name: undefined` (and every field undefined for the list) | no | **Node moves** to Python's raise | `KeyError: 'name'`; `TypeError: list indices must be integers or slices, not str` | J103-D3: **landed** (both raise Python's; see *J103-D3* below) |
| A3 | 12 | tool assets holding `NaN`, `12345678901234567890`, a BOM, `{"name": `, 100,000 levels; schemas `{"a": 1} x`, empty | CPython `json`: NaN read; the int exact; `JSONDecodeError: Unexpected UTF-8 BOM (decode using utf-8-sig): line 1 column 1 (char 0)`, `Expecting value: line 1 column 10 (char 9)`, `Extra data: line 1 column 10 (char 9)`; deep: `RecursionError` | `JSON.parse`: `SyntaxError` for NaN, the BOM, broken, trailing, empty (V8's sentences); the int rounded (`12345678901234567000`); deep: `RangeError` | no (pyjson carries the exact int) | **Node moves**: the loaders read through pyjson (CPython's answers) | CPython's `JSONDecodeError` sentences as pyjson prints them; deep nesting: the "nested too deeply" refusal of J103-A3 | J103-D3: **landed** but two parts (CPython's values and sentences on both; the class name of a malformed asset `SyntaxError` on Node until `shiftwork.ts` reads `PyJSONDecodeError`; deep nesting: J103-DM); J103-DM: **landed** (the class `JSONDecodeError` on both, F4 (i); every loader refuses past 512 levels as `ValueError: <kind> asset <path> is nested too deeply ...`; the 8 pins are enforced equalities; see *J103-DM* below) |
| X1 | 3 | `rank([{id:'a', sha:'x'}, {id:'b', score:'-1', ...}], 'minimize')`; an entry without `id`; ids `2` and `1` | `KeyError: 'score'`; `KeyError: 'id'`; sorts the int ids (`1`, then `2`) | sorts the scoreless entry as 0; `TypeError: b is not iterable`; `TypeError: a is not iterable` | no | **Node moves** to Python (a missing key raises; ids compared as Python compares them) | `KeyError: 'score'`; `KeyError: 'id'` | J103-D2: **landed** (both answer Python's; see *J103-D2* below) |
| L1 | 2 | a 200 body `{"choices":[{"message":{"content":"caf\xe9"}}]}` (Latin-1 byte; once with `charset=iso-8859-1`) | `UnicodeDecodeError: 'utf-8' codec can't decode byte 0xe9 in position 38: invalid continuation byte` escapes `chat` | answers `content: "caf�"` | no | **Node moves**: refuse (Python's answer, as one sentence) | `the model's answer is not UTF-8 (byte 0xe9 at 38)` | J103-G2 |
| L2 | 3 | the OK body in UTF-16 (BOM, no BOM) and UTF-32 | answers (`json.loads(bytes)` detects the encoding): `content: "drafted"` | `JSONDecodeError: Expecting value: line 1 column 1 (char 0)` | no | **Node moves**: port the detection into pyjson | none | J103-G2 |
| L3 | 1 | a gzip-compressed OK body with `Content-Encoding: gzip`, not asked for | httpx decodes it; answers `content: "drafted"` | `JSONDecodeError: Expecting value: line 1 column 1 (char 0)` | the compressed bytes only (R4-gzip) | **decided here: Node moves**: both decode a body whose `Content-Encoding` is `gzip` or `deflate` (a per-runtime zlib call; the decompressed content is the answer), asked for or not | another `Content-Encoding`: `the model's answer is encoded as <name>, which this client does not decode` | J103-G2 |
| L4 | 1 | `usage` of `1180591620717411303424` / `18446744073709551617` | exact ints | doubles (`1.1805916207174113e+21`, `18446744073709552000`) | no (pyjson carries the exact int) | **Node moves** to the exact int | none | J103-G2 |
| L5 | 1 | a response body nested 100,000 levels | `RecursionError` | `RangeError` | no | **both move**: one "nested too deeply" refusal at J103-A3's limit | `the model's answer is nested too deeply (more than <A3's limit> levels)` | J103-G2; the pin: J103-DM **enforced** (J103-AY landed `chat response is nested too deeply (more than 512 levels), so this refuses to read it`, `BantamError`, on both; measured after the merge) |
| L6 | 3 | a 500 / 404 error body `caf\xe9` with `charset=iso-8859-1`; a 404 body in UTF-16 | decoded by the declared charset: `server error 500: café`, `API error 404: 'café'`, `'nf'` | always UTF-8: `caf�`, `'n\x00f\x00'` | no | **Node moves** to Python (the declared charset) | the present sentences with the decoded body | J103-G2 |
| L7 | 1 | the header names of one OK request | `accept, accept-encoding, authorization, connection, content-length, content-type, host, user-agent`; `Connection: keep-alive`, `Accept-Encoding: gzip, deflate`, `User-Agent: python-httpx/<v>` | `authorization, connection, content-length, content-type, host`; `Connection: close` | the line order and case, and the library's own `Host` / `Content-Length` lines (values equal) | **decided here: Python moves**: the header SET is chosen once in the TS and both transports send exactly `Host`, `Content-Length`, `Content-Type: application/json`, `Authorization`, `Connection: close` (Node's set today: no `Accept`, no `Accept-Encoding`, no `User-Agent`) | none | J103-G2 |
| L8 | 5 | base URL `127.0.0.1:<port>/...`, `localhost:<port>/...`, empty, `ftp://127.0.0.1:<port>/...`, ` http://127.0.0.1:<port>/...` (a leading space) | `TransportError: chat failed after 3 attempts: Request URL is missing an 'http://' or 'https://' protocol.` (after 3 attempts) | `TypeError: Invalid URL` / `Protocol "ftp:" not supported. Expected "http:"` at once; the leading space trimmed and sent | no | **both move**: one `BantamError` before the first attempt; the URL is not quoted (L10: it may hold credentials) | `the model endpoint URL must start with http:// or https://` | J103-G2 |
| L9 | 1 | a base URL whose path holds `\x` | sends the path with the backslash | WHATWG URL turns it into `/x` | no | **Node moves** to Python (the path as given) | none | J103-G2 |
| L10 | 2 | `http://u:p%40ss@127.0.0.1:<port>/...`; `http://u@...` | `Authorization: Basic dTpwQHNz` (`Basic dTo=`), replacing Bearer | `Authorization: Bearer none`, credentials dropped | no | **Node moves** to Python | none | J103-G2 |
| L11 | 5 | API keys `sk-abc\n`, `sk-é`, `sk-ไทย`, empty, ` sk ` | `TransportError: ... Illegal header value b'Bearer sk-abc\n'` (QUOTES THE KEY) or `UnicodeEncodeError` | `TypeError: Invalid character in header content ["Authorization"]`, or sends it | no | **both move**: refuse before sending, one `BantamError` that does not quote the key (a security fix) | J103-A3's sentence | J103-A3 (wave 1): **landed**; the 5 pins: J103-DM **enforced** equalities (see *J103-DM* below) |
| L12 | 1 | `timeout=0` | every attempt fails: `TransportError: chat failed after 3 attempts: <the library or OS words>` | 0 read as no timeout; answers | the failure tail's words only (masked) | **Node moves**: 0 is no time | the transport-failure sentence (F13) | J103-G2 |
| L13 | 4 | `HTTP_PROXY` / `http_proxy` / `ALL_PROXY` naming the stub, `NODE_USE_ENV_PROXY=1`; base a closed port | goes through the proxy (`viaProxy: true`); answers | ignores the variables (`agent: false`): `TransportError: chat failed after 1 attempts: <the OS words>` | the proxy mechanism per transport only | **Node moves** (accepted under Q10): both honour the proxy variables and `NO_PROXY` (the `NO_PROXY` spec already agrees) | none | J103-G2 |

Overlaps J103-DM reconciles after job A merges: J103-A3 adds the L11 case to
`suites/llm-client.mjs` and its fix turns L11's 5 pins red (DM replaces them with A3's enforced
case); A3's fixed `pyjson` depth limit changes the A3 deep, C9 and L5 pins.

### J103-D2: `experiment` generated, X1 enforced; `errors` NOT generated (stopped)

**`experiment` is generated.** `runtime-ts/src/experiment.ts` is compiled in the G1-G9 call
(`_generated/experiment.py`); `bantamkit/experiment.py` is a shim over it that keeps
`CANDIDATE_DIMENSIONS`, `full_sha`, `score_value`, `rank` and `spent` and their Python types (a
score a `float`, a spend an `int`, the dimensions a tuple; an int past 2**53 reaches `spent` as the
exact BigInt the TypeScript sums, as `shiftwork.ts`'s `exactLine` hands one over). The five adapter
rows the generated shift work called (J102-B 156 `fullSha`, 157 `scoreValue`, 158 `rank`, 173
`spent`, 174 `CANDIDATE_DIMENSIONS`) are DELETED, not retargeted: `shiftworkcore.ts` and
`shiftwork.ts` are compiled in the same call, so ts2py resolves their imports itself (`from
.experiment import ...`), and no other compile set imports `experiment.ts`. Two rows are added,
`PyKeyError` and `PyTypeError` (`pysem.ts`): CPython's `KeyError` / `TypeError` with JS's Error
face, which X1 raises (RULES.md, *J103-D2*).

**X1 (was UNRULED, J99-1; direction Python's, Q10): landed, Node moved.** `rank` computes every
key first in list order, `score` before `id`, and compares ids as CPython does (`==`, then `<` only
where they differ; when every id is a string the library sort, otherwise CPython's `count_run` and
`binarysort`, as `sortScored` in `memory/store.ts`). Both runtimes now answer, measured on the
unit's start 2d4389af (rank unchanged since v0.40.0 on both sides) and on its end:

| input (`rank(entries, 'minimize')`) | Python before = after | Node before | Node after |
|---|---|---|---|
| `[{id:'a', sha:'x'}, {id:'b', score:'-1', ...}]` | `KeyError: 'score'` | ranks it as 0 | `KeyError: 'score'` |
| `[{score:'1', sha:'x'}, {id:'b', score:'1', ...}]` | `KeyError: 'id'` | `TypeError: b is not iterable` | `KeyError: 'id'` |
| ids `2`, `1`, scores tied | `1`, then `2` | `TypeError: a is not iterable` | `1`, then `2` |
| `[[1], {id:'b', ...}]` | `TypeError: list indices must be integers or slices, not str` | ranks it | the same `TypeError` |
| `[{id:'b', ...}, null]` | `TypeError: 'NoneType' object is not subscriptable` | `TypeError: Cannot read properties of null (reading 'score')` | the same as Python |
| ids `'a'`, `1`, scores tied | `TypeError: '<' not supported between instances of 'int' and 'str'` | `TypeError: a is not iterable` | the same as Python |

Python's value, class name, `str()`, `repr()` and `args` do not move; its exception is now a
subclass of the builtin (`type(e) is KeyError` false; CHANGELOG *Changed (Python)* 220, migration
row 220). Node: *Changed (npm)* 90. The three J99-1 pins are enforced cases and three specs are
added (`--suite validate`: `rank/an entry without score`, `/an entry without id`, `/a numeric id`,
`/a list entry`, `/a null entry`, `/a str id tied with an int id`, each with a literal per side).
Forced: a JSON id `2.0` is the number 2 in JS, so a `TypeError` naming it says `int` where CPython
holding a float says `float`. Not measured: past 64 entries CPython merges runs (`sortScored`'s
edge).

**`errors` is NOT generated: J103-D2 stopped on that row.** `errors.ts` compiles (a constructor in
an Error subclass is outside the subset, so `name` becomes a class field holding
`e.constructor.name`; kept out of the tree), and `bantamkit.client.BantamError` could be that
class. Measured with it in place (pure, 9 classes x 7 argument shapes, `str` / `repr` / `args` /
pickle / `except` / `issubclass`): one string message (ASCII, Unicode, empty) moves nothing; four
shapes move 92 of 492 fields, because the generated class constructs as JS's `Error` (one message,
`String()` of it): `BantamError()` reads `BantamError('')` with `args` `('',)`; `BantamError(None)`
`str` `'null'` (was `'None'`); `BantamError(5)` `args` `('5',)`; `BantamError('a', 'b')` `str` `'a'`
(was `"('a', 'b')"`), the same for every subclass. The brief says none may move, and C7's accepted
direction (Python's `str()` spelling) points the other way for `None`, so the row waits for the
owner. The `BantamError` adapter row and its lazy `_JsError` hybrid stay as they were.
**NOW (J103-U4, owner ruling 2026-12-12, design B): `errors` is generated.** `BantamError` keeps
CPython's construction through a `[[python_args]]` host row; the hybrid and its adapter row are
retired. See *J103-U4* below.

### J103-D3: `assets` generated, A1-A3 enforced (A3 but two parts)

**`assets` is generated.** `runtime-ts/src/assets.ts` is compiled in the G1-G9 call
(`_generated/assets.py`); `bantamkit/assets.py` is a shim over it that keeps `assets_root` a
`pathlib.Path`, `load_tool` a `Tool`, an int past 2**53 an `int`, and CPython's `JSONDecodeError` /
`UnicodeDecodeError` classes. The six adapter rows that held the hand-written loaders (`assetsRoot`,
`loadSkill` 125, `loadSchema` 159, `loadToolAsset` 160, `AssetNotFound`, `loadLang` 195) are
DELETED: every generated importer is compiled in the same call. The pack is read through `pyfs`
(`pyJoin`, `pyExists`, `pyReadText`) and `pyjson` (`parseJsonHostDepth`), so the answers are
Python's by construction.

**The seam is FORCED.** Where the installed package's own files are cannot be one source: Node reads
`import.meta.url`, Python `__file__`, and each registry installs its own package (npm's pack sits one
level above `dist/`, the wheel's beside `bantamkit/`). `runtime-ts/src/assetsseams.ts` (not
compiled) holds `packagedAssetsDir` and `repoAssetsDir`, two `[[adapter]]` rows (`contract = "str"`);
the order of the arms and the refusal are in `assets.ts`, once.

**A1 (Node moved).** `BANTAMKIT_ASSETS` is spelled as `pathlib` spells it on both sides: `/x//y/` and
`/x/y/.` read `/x/y`, a `..` is kept and resolved by the OS (through a symlink, `hop/../../loaders`
finds what Python finds; `path.join` dropped `hop/..`). Ruled (Q3b, a LANGUAGE difference): the root
is a `Path` on Python, a string on Node, because JS has no path type; the string values are equal
(`--suite validate`: `J99-1 validate::assets_root/the return type`, `ruling:`, beside the enforced
`assets_root/...` value cases). Also moved, the same mechanism (`Path.exists()` raises where it
cannot look): a loader over a directory it cannot search throws `PermissionError: [Errno 13]
Permission denied: <path>` on Node, where it said `... asset not found` (not a J99-1 row; measured
by hand, CHANGELOG *Changed (npm)* 91).

**A2 (Node moved).** `load_tool` reads each key as `data["name"]` does: `KeyError: 'name'` (or
`'description'`, `'parameters'`), `TypeError: list indices must be integers or slices, not str`,
`TypeError: string indices must be integers, not 'str'`, `TypeError: '<type>' object is not
subscriptable`.

**A3 (Node moved, two parts wait).** `NaN`, the infinities, the exact int and `__proto__` are
CPython's; a malformed asset's sentence is CPython's (`Unexpected UTF-8 BOM (decode using
utf-8-sig): line 1 column 1 (char 0)`, `Expecting value: ...`, `Extra data: ...`). Two parts stay
UNRULED pins: the class name (`JSONDecodeError` on Python, `SyntaxError` on Node), because
`shiftwork.ts`'s `accountingSchema` reads the refusal by the name `SyntaxError` (J103-A3's file in
wave 1; 144 of the sweep's 153 Python/Node differences); and 100,000 levels (`RecursionError` /
`RangeError`), which waits for J103-A3's depth limit (J103-DM). No depth limit is added here.

**Not fixed, reported.** `pyJoin('//')` answers `/` on Node where `str(PurePath('//'))` is `//`
(`pyfs.ts`'s `parsePath`: `'//'.split('/')` gives three empty parts); a root override of exactly
`//` (6 of the sweep's 500 spellings) is the only A1 input still apart. Fixing it moves other
`pyfs` answers, so it is left to `pyfs.ts`'s owner. **Now fixed by J103-D8** (see *J103-D8*
below): Node answers `//` as Python does; the 6 calls agree.

Python: values, `str()`, `repr()`, `args` and class names moved on none of the 4,061 sweep calls; the
class hierarchy moved (`AssetNotFound` from the generated module, `KeyError` / `TypeError` the
`pysem` subclasses: CHANGELOG *Changed (Python)* 221, migration row 221). Node: *Changed (npm)*
91-93.

### J103-D4: the contract loader generated, one YAML subset reader; C1-C5 enforced (C10 not landed)

**`contractdoc` is generated.** The subset reader (`parseContractDocument`, `ContractParseError`)
and `loadContract` / `REQUIRED_KEYS` moved out of `runtime-ts/src/contract.ts` into
`runtime-ts/src/contractdoc.ts`, compiled in the G1-G9 call (`_generated/contractdoc.py`).
`contract.ts` re-exports every name it exported (npm's `index.js` export set is unchanged: 141 names
before and after). `bantamkit/contract.py`'s `load_contract` calls the compiled loader (a plain
`dict`; a non-UTF-8 file still raises CPython's `UnicodeDecodeError`) and no longer imports `yaml`;
`ContractParseError` is a public name of `bantamkit.contract` (J102-C row 3), the same class on both
runtimes. `parse_contract_document` stays in `_generated.contractdoc` only: no test mirrors
`contract.ts`'s export set on Python, and it is not on Q9's list (J102-C's family A3, not A1/A2).
The contract's path is built with `pyJoin` / `pyExists`, as the asset loaders are since J103-D3
(Node moved: CHANGELOG *Changed (npm)* 95). One new adapter row: `resolveImplicitTag` (the codec
call's compiled function). PyYAML is still imported by `profile`, `critique`, `evalrun`,
`criticreplay`, `memory/factcodec`, `memory/divergence` and `hookadapter` (the dependency is job
A's to drop; `runtime-py/pyproject.toml` is untouched).

**The subset.** One left-to-right pass over the lines (split at `\n` only, after `pyReadText`'s
universal newlines; since J103-DX (F1) the reader itself splits at `\r\n`, `\r` and `\n`, so
`parseContractDocument(text)` answers what `loadContract` answers for the same file). Everything it reads, `yaml.safe_load` reads to the same mapping except the two
C4 rules; everything else is one `ContractParseError` naming the line, `... which is outside this
reader`. One reader for the pack: J102-C row 32's assets (`profile`, `critique`, `evalrun`,
`criticreplay`) extend this module rather than add a second one.

| shape | read or refused | sentence (`line N ...`) |
|---|---|---|
| blank line (spaces), whole-line comment (`#` after spaces) | read (skipped) | |
| one `---` before the first entry | read (skipped) | |
| `key: "double-quoted"` closing on its line, YAML 1.1's escapes, an optional comment after | read | |
| `key: plain` on one line that PyYAML's resolver reads as a string; ` #` starts a comment; spaces stripped (a no-break space kept) | read | |
| a key is its text (`yes:` is `"yes"`); U+0085 inside double quotes kept (C4) | read | |
| a repeated key | read: first place, last value | |
| empty or comment-only document (C5) | the empty mapping: `missing key(s): ...` | |
| a character YAML does not allow (C0 / C1 controls but tab and `\n`, U+FFFE, U+FFFF) | refused | `holds U+0007, a character YAML does not allow` |
| U+0085, U+2028, U+2029 outside double quotes, in a comment too (C3) | refused | `holds U+2028, a YAML line break, outside a double-quoted value` |
| a tab outside double quotes and outside a comment's text (C3) | refused | `has a tab outside a double-quoted value or a comment` |
| `---` later, `...`, a line opening `!`, `&`, `*`, `<<` (C1, C2) | refused | `uses a tag, an anchor, an alias or a second document` |
| a line not `key:` + space or end: indented, a BOM, `- `/`? ` first, a quoted key, a key opening with a YAML indicator (`%`, `@`, a backtick, `,`, `\|`, `>`, `[`, `]`, `{`, `}`, `#`, a quote), a key holding ` #`, `a:b: v`, a non-mapping document (C1, C2, C5) | refused | `is not a root "key: value" entry` |
| a key over 1024 characters (YAML's implicit-key limit) | refused | `has a key over 1024 characters` |
| no value, `#` right after the colon's spaces, `\|`, `>` (C1) | refused | `opens a block scalar or an empty value` |
| a value opening `'`, `[`, `{`, `!`, `&`, `*`, `? `, `: ` (C1) | refused | `opens the value with a single quote, a flow collection, a tag, an anchor or an alias` |
| a plain value opening `-`/`?`/`:` alone or before a space, or `%`, `@`, `` ` ``, `,`, `]`, `}` (C3) | refused | `opens the value with the YAML indicator '-'` |
| `: ` or a final `:` inside a plain value (C3) | refused | `has ': ' or a final ':' inside a plain value` |
| a plain value resolving to int, float, bool, null, timestamp, ... (C1) | refused | `is a plain scalar resolving to tag:yaml.org,2002:int, and every contract value is a string; that is outside this reader` |
| content after the closing quote (C2) | refused | `has content after the closing quote` |
| `\q` (unknown), `\x4` (short), `\U00110000` (past U+10FFFF) (C2) | refused | `has an unknown escape \q`; `has a malformed \x escape` |
| a double-quoted value not closing on its line (C1) | refused | `has a double-quoted scalar that does not close on its own line` |

**Rows.** C1 (Python moved: refused, 16 pins), C2 (Python moved to the one-line sentence, 6), C3
(Node moved: refused; the family is every line YAML refuses that the old reader read, 3 pins plus 13
new specs), C4 (Python moved, 2), C5 (Python moved, 3; Node unchanged on those three, moved for a
BOM before a comment and a no-break-space line). Each is an ordinary enforced case comparing the two
runtimes with a literal per side (`--suite validate`, `J99-1 validate::load_contract/...`). Red
proof: the new harness and pins over the starting SHA 302caa3e: 122 failures, every one a
`load_contract` key. **C10 not landed**: `extract_json('')`'s class (`ValueError` / `PyValueError`)
is in `contract.ts`'s `extractJson`, not on the loader's path; it stays pinned for J103-D6, which
compiles `contract.ts` with `pyjsonschema`.

**Not handled, recorded.** The reader counts YAML's 1024-character key limit in code points, as
PyYAML does. The draft sentences of the decision table for C3 were finalised wider (one sentence
per mechanism, the whole family). Python: CHANGELOG *Changed (Python)* 222-225, migration rows
222-225; Node: *Changed (npm)* 94-95.

### J103-D5: the contract renderers generated; C6-C8 enforced; nine Python-only sentences ported (`render_evidence` not landed)

**`contractrender` is generated.** Every renderer moved out of `runtime-ts/src/contract.ts` into
`runtime-ts/src/contractrender.ts`, compiled in the G1-G9 call (`_generated/contractrender.py`):
`schemaRetryFeedback`, `parseErrorMessage`, `validationErrorMessage`, `documentManifest` (with
`omissionLine`, `packageMediaLine`, `packageLine`), `documentPage`, `documentOffsetPastEnd`,
`bantamkitReadUnknownPart`, `documentError`, `toolFailed`, and `fillTemplate` in place of
`pyFormat`. `contract.ts` re-exports every name it exported (npm's `index.js` export set is
unchanged). `bantamkit/contract.py` binds each renderer to the generated function (its
`UnicodeDecodeError` re-raised as CPython's) and keeps by hand only `load_contract`'s wrapper,
`extract_json`, `schema_error` and its machinery (J103-D6), and `render_evidence`.

**Python's own record semantics, through one seam module.** The renderers take records as Python
does (a `dict` read with `entry["key"]`, `entry.get(...)`, `int(...)`, `", ".join(...)`, a
three-way unpack), so every record operation goes through `runtime-ts/src/contractseams.ts`, a
module that is not compiled: each export is an `[[adapter]]` row (`cr_*`, 14 rows, 294 -> 308)
whose Python half is the builtin itself and whose Node half ports CPython's builtin with its
sentence (`KeyError: 'size'`, `invalid literal for int() with base 10: 'x'`, `sequence item 1:
expected str instance, int found`, `unhashable type: 'list'`). The Node error is an `Error` whose
`name` is the builtin class's. `pyStr` is `str()`: `reprValue` over the value as CPython reads the
JSON text `JSON.stringify` writes (an integral number under 1e21 is an `int`).

**Rows.** C6 (both moved, 10 pins): `{name}` fields only; `{{` / `}}` a brace; anything else one
`BantamError`: `contract template '<key>' wants field '<text>'`, `contract template '<key>' has an
unmatched '{'`, `contract template '<key>' has an unmatched '}'`. C7 (Node moved, 13 pins):
`str()`'s spelling (`None`, `True`, `['a', 1]`, `{'a': 1}`). C8 (Node moved to the raise, 9 pins;
Python moved for the unknown contract key only, `contract missing key: <key>`, as Node answered).
Each is an ordinary enforced case comparing the two runtimes with a literal per side (`--suite
validate`, `J99-1 validate::parse_error_message template/...`, `.../document_error/...`,
`.../document_manifest/...`); 66 new specs cover the nine ported sentences and the record errors.
Red proof: the new harness and pins over the starting SHA 1859e36d: 196 failures, every one a
renderer key.

**The nine Python-only sentences** (`schema_instruction`, `critique_feedback`,
`json_answer_retry`, `loop_note`, `loop_warn`, `document_unknown`, `document_paste`,
`tool_arguments`, `tool_argument_types`; J102-C row 17) are written in `contractrender.ts` as they
answer on Python: no Python answer moved, Node gains them in `dist/contract.js`. `index.ts` does
not export them (not the agent API J103-V1 exports). **`render_evidence` not landed**: it reads
`Message` dataclass attributes, and compiled code reads a value through `_js_get`, which answers
`undefined` for a dataclass attribute (measured: `_js_get(Message(role='assistant'), 'role')` is
`undefined`); it also calls `truncate`, which has no TS twin. It stays hand-written for J103-G2
(job G's `Message`), and it still formats with `str.format` (C6 does not reach it).

**`.trimEnd`.** No `trimEnd` is left on the renderers' path (J103-D4's reader removed the two
uses); the row is moot.

**Forced, recorded.** A JS number has no float `2.0` (`str()` prints `2`), an integer past 2**53
is a double (`1152921504606846976 rows, numbered 0 to 1152921504606846976`), an integral float
(`2.0`) types as `int` in a sentence naming its type, and a JS object lists integer-like keys first
(`schema_instruction({"b": 1, "1": 2})` dumps `{"1": 2, "b": 1}` on Node). Python: CHANGELOG
*Changed (Python)* 226-227, migration rows 226-227; Node: *Changed (npm)* 96-99.

### J103-D6: `schema_error` and the schema check generated; F18 and C10 enforced; the engine stays per runtime

**What is generated.** `runtime-ts/src/contract.ts` (`extractJson`, `schemaError`, `unfenced`,
`clipDetail`) and the new `runtime-ts/src/schemacheck.ts` (the caller-schema half that was in
`pyjsonschema.ts`: the dialect (`dialectOf`, `pyUrlNormalize`, the draft-3 sentence), `pyEqual`,
`clipText`, the one-resource pre-scan, the pattern pre-scan, `checkSchema` with its tables, and
every sentence: the unsupported-pattern, pattern-budget, not-a-regular-expression,
pointer-to-nowhere and unknown-anchor sentences) are compiled in the G1-G9 call
(`_generated/contract.py`, `_generated/schemacheck.py`). `prepareSchema` runs the four steps
`schemaError` and `validate` run first, in the order both runtimes ran them. Python's
`schema_error` and `extract_json` are the generated functions behind thin wrappers that convert
the value and re-raise CPython's own `ValueError` / `JSONDecodeError`. Adapter 154
(`schemaError`) is retired: the generated shift work calls the generated `schemaError`.

**What stays per runtime, and why (FORCED).** The JSON Schema ENGINE: Python runs the
`jsonschema` library (`bantamkit/contract.py` `_schema_failure`: `check_schema` under the chosen
dialect's validator class, then `best_match(iter_errors(...))`), Node runs
`runtime-ts/src/pyjsonschema.ts` (`schemaFailure`: `iterErrors`, `bestMatch`, `absolutePath`;
not compiled), reached from the generated code through the `schemaFailure` row. Pattern
compilation: Python's `re` (`_re_pattern_error`, `_pattern_unsupported`), Node's translator
(`pyRePatternError`, `pyRePatternUnsupported`). The pattern budget's mechanism: a child
interpreter on Python (`_PatternChild`, `_BoundedRe`), `node:vm` on Node; the 500 ms constant and
its sentence are `schemacheck.ts`'s. The engine's own sentences (a validation error's message)
are each library's, held equal by `--suite validate` as before.

**Rows.** F18 (Python moved, 50 pins flipped to enforced equality): a malformed caller schema is
refused with the port's sentence, `PyJsonSchemaUnsupported: jsonschema seam: the schema: <keyword
path> <must ...>, got <shape>`, where Python raised `jsonschema.SchemaError` quoting the 2020-12
metaschema path. The 33 gated shapes refused under a dialect now compare their words too (32
cases); the one the engine refuses lazily (`{"$ref": 3}` under draft 4, whose metaschema has no
`$ref`: Python `AttributeError: 'int' object has no attribute 'startswith'` from `referencing`,
Node `jsonschema seam: $ref must be a string, got int`) stays compared by the bit, named in
`validate.mjs` (`ENGINE_LAZY`). C10 (Node moved): `extractJson('')` throws an error named
`ValueError`. Red proof: the new harness and pins over the starting SHA e8eb4d24: 84 failures
(50 + 32 F18 word cases, 2 C10). Python: CHANGELOG *Changed (Python)* 228-229, migration rows
228-229; Node: *Changed (npm)* 100-102.

**Still apart, measured, not moved here.** A schema the compiled check accepts and only
`jsonschema`'s metaschema refuses (`{"title": 3}`, `{"prefixItems": []}`, a `dependentRequired`
list with a repeat): Python raises `SchemaError`, Node validates (30 of J103-D6's 6,183 swept
pairs; unchanged from the base; one answer since J103-DX, F4 (ii)). Recursion past the stack (`{"$ref": "#"}`): `RecursionError` /
`RangeError` (8). A draft-4 `patternProperties` key `re` cannot compile, searched lazily: Python
`re.error`, Node the port's sentence (1). `JSONDecodeError` / `PyJSONDecodeError` from
`extract_json` (60; the class name of a malformed text, A3's family). An int past 4,300 digits:
Python's `ValueError` is answered as unparseable, Node reads it (labelled FORCED here; not forced,
and since J103-DX (F3) one answer: Node refuses it as CPython does).

### J103-D7: the G11 perf residue (no answer moves)

J103-D2, D3, D5 and D6 measured the generated `experiment`, `assets`, contract renderers and
schema check slower than the code they replaced. J103-D7 profiled each (cProfile on pure Python,
the pieces timed on the mypyc build) and fixed the causes where they live: eleven runtime fast
paths (`tools/ts2py/RULES.md`, *J103-D7*), three adapter rows that keep the tagged `PyValue` tree
off two hot paths (`parseJsonPlainHostDepth` for the asset loaders; `jsonDocument` /
`documentFailure` for the output `schemaError` validates), and behaviour-neutral respellings in
`experiment.ts`, `contractrender.ts` (`fillTemplate`) and `contract.ts` (`extractJsonSource`).
The Python `spent` wrapper scans the lines for an int past 2**53 once and copies them only when
one is there. No answer moved: J103-D2's (3,165 calls), D3's (4,061), D4's (9,332), D5's (36,904)
and D6's (12,273) sweeps, base 70599e80 against the new tree, 0 differing calls pure and Node (one
D3 Node call names the checkout's ignored `runtime-ts/assets` packing copy, present in the
worktree and absent in the fresh base: the tree, not the code). The perf table, the targets met
and the rows left above target with their floor are in J103-D7's report.

### J103-D8: a path of exactly two separators keeps both (`pyfs.ts` `parsePath`)

Found by J103-D3 (A1, the last input apart). Was: `pyJoin('//')` answered `/` on Node where
`str(PurePosixPath('//'))` is `//`, because `parsePath` counted the empty pieces of
`'//'.split('/')` (three: the third is the empty text after the second separator) as three leading
separators. Ruled: nothing (not a forced difference; the TypeScript was wrong about `pathlib`).
Now: `parsePath` reads the root off the text as `posixpath.splitroot` does (`//` when the path
starts with exactly two separators, `/` for one or three or more), and every `pyfs` answer built on
it is CPython's: `pyJoin('//')`, `pyParent('//')`, `pyExpanduser('//')` and `pyJoin('/x', '//')`
are `//`, `pyJoin('//', 'facts')` is `//facts` (all were `/` / `/facts`). Node moved; Python's
halves are `pathlib` itself and did not move. POSIX only (the Windows arms are `ntpath`'s).

Measured before the change, CPython 3.12.13 against `dist/memory/pyfs.js` over every string of
`/`, `.`, `a`, `~` up to length 7 (21,845 strings, eight functions) and `pyJoin` over every pair up
to length 4 (116,281 pairs): 601 Node answers moved, every one an input holding a part that is
exactly `//`; afterwards Python and Node differ only where `PurePath('/').with_suffix(...)` raises
`ValueError: ... has an empty name` and `pyWithSuffix` answers the path (87 calls: `''`, `.`, `/`,
`//` and every spelling of them; a separate defect, not this row, reported in J103-D8's report). In
a targeted probe (35 spellings, 18 joins) no `pyResolve` / `pyRealpath` answer differed before or
after. Through the product (assets override,
memory pin and `--store`, `start`, shift work `status`): only the 23 calls whose input was `//`,
`//.` or `//./` moved. J103-D2..D6's sweeps (65,735 calls a runtime): 6 Node calls moved, J103-D3's
six `BANTAMKIT_ASSETS=//` calls, which now agree with Python. Enforced by `--suite store`
(`PurePosixPath with exactly two leading separators (J103-D8)`, compared and pinned as a literal per
side) and `--suite validate` (J99-1 `assets_root` / loader specs under `//`, `//.`, `//./`, `///`).
CHANGELOG *Changed (npm)* 103; no Python row (no Python answer moved).

### J103-DX: the review's findings (J103-DR, F1-F8) and the driver's three rows

**F1: the reader splits at universal newlines.** Was (since J103-D4): `documentLines` split at `\n`
only, so `parseContractDocument` (public on npm; `_generated.contractdoc` on Python) kept the `\r`
of a CRLF text (`'a: v\r\nb: w'` read `{a: 'v\r', b: 'w'}`) and refused a quoted value before CRLF
(`line 1 has content after the closing quote`), on both runtimes; `loadContract` was not affected
(`pyReadText` applies universal newlines first). Now it splits at `\r\n`, `\r` and `\n`, and every
one of the eight `parse_contract_document/...` specs (`--suite validate`, a differential case and a
literal per side) reads `yaml.safe_load`'s mapping. Both runtimes moved (one generated function);
the Python half is private. Red proof: the new harness and pins over 49af07b2: 12 failures (six
literals a side); `runtime-ts/test/contract.test.mjs` 1 failure. CHANGELOG *Changed (npm)* 104.

**F2: the builtin-named error classes pickle again.** Was (since J103-D2 / D3 / D6): `PyKeyError`,
`PyTypeError` and `PyBuiltinValueError` (`adapters.py`) name the builtin (`__module__ = "builtins"`,
`__name__ = "KeyError"` ...), so `pickle` looked the class up, found the real builtin and refused
(`PicklingError: Can't pickle <class 'KeyError'>: it's not the same object as builtins.KeyError`),
pure and compiled; 0.40's builtins pickled. Now each reduces to `(<builtin>, self.args)`: the
round trip is the builtin with the same `args`, `str()` and `repr()`. Python only (Node has no
pickle). Enforced by `test_experimentation.py``::test_rank_errors_pickle_as_the_builtin`,
`…::test_the_builtin_value_error_pickles_as_value_error` and `test_assets.py`
`::test_load_tool_raises_as_data_name_does` (now with the round trip); red proof over 49af07b2: 10
failed. CHANGELOG *Changed (Python)* 220 and 221 extended (one sentence each); migration rows 220,
221.

**F3: CPython's 4,300-digit int limit, one answer.** Was: an int token past 4,300 digits was the
builtin `ValueError` on Python (`json.loads` / `raw_decode` apply `sys.int_max_str_digits` at the
token) and a BigInt on Node, labelled FORCED ("a JS BigInt has no limit"). Not forced: the limit is
a conversion rule a port applies or drops. The driver's direction: J89-5d's (Python reads past the
limit, as the dream's counts do) where it applies; it does not apply here, because a JSON value
that wide has no `str()` / `repr()` / `json.dumps` on Python either (each raises the same
`ValueError`), so the value could not reach `extract_json`'s caller or a schema sentence without
moving the process-wide limit, which a library must not do. So Node moved: `pyjson.ts`'s scanner
refuses such a token, at the token, with CPython's sentence (`PyBuiltinValueError`, now defined in
`pyjson.ts` and re-exported by `contractseams.ts`), in the three decoders that stand for CPython's
on these paths: `rawDecode` (`extractJson`), `parseJsonIntLimited` (`schemaError`'s whole-text read,
the `pyJsonLoads` row's Node half) and `parseJsonPlainHostDepth` (the asset loaders). Every other
reader of `pyjson` keeps reading such an int (not a row here). New sentence: none (CPython's own,
`Exceeds the limit (4300 digits) for integer string conversion: value has N digits; use
sys.set_int_max_str_digits() to increase the limit`). Still apart, PLATFORM: a process that sets
`PYTHONINTMAXSTRDIGITS` or calls `sys.set_int_max_str_digits` moves Python's limit; Node's stays at
CPython's default. Enforced by 18 `--suite validate` specs (`extract_json/int digits: ...`,
`schema_error/int digits: ...`, `load_tool_asset/digits`, `load_tool/digits`, `load_schema/digits`
and their 4,300-digit controls; a differential case and a literal per side) and
`runtime-ts/test/contract.test.mjs`. Red proof over 49af07b2: 36 failures (18 differential, 18 Node
literals); the npm test 1 failure. CHANGELOG *Changed (npm)* 105; no Python answer moved.

**F4 (ii): a schema only the metaschema refused.** Was: the generated check (`schemacheck.ts`) did
not type the annotation and content keywords, `prefixItems`' length or `dependentRequired`'s
uniqueness, so a schema such as `{"title": 3}` was `SchemaError` on Python (`jsonschema`'s
`check_schema`, run after the generated check) and valid on Node: 31 of J103-D6's 6,183 swept
`schema_error` calls and 44 of its 5,048 `check_schema` calls. Now the generated check types
`title`, `description` (draft 4 on), `examples` (6 on), `$comment`, `readOnly`, `contentMediaType`,
`contentEncoding` (7 on), `writeOnly`, `deprecated`, `contentSchema` (a subschema, recursed),
`$vocabulary` (an object of booleans) (2019-09 on) and `$recursiveAnchor` (a boolean in 2019-09, an
anchor string in 2020-12), refuses an empty `prefixItems` (2020-12) and a repeat in a
`dependentRequired` list (2019-09 on), each in the existing sentence forms (`... must be a
string, got int`, `... must be a non-empty array`, `... must have unique items, got 'b' twice`).
Node moved (refuses), and Python's words and class moved with it (`PyJsonSchemaUnsupported`, as
F18). Every refusal is the FIRST keyword in the schema's order the check refuses, so a schema the
check refused already for a later keyword now names the earlier one (86 such calls in D6's corpus:
53 `check_schema`, 33 `schema_error`; the refusal bit unchanged, both runtimes alike). Python's
`check_schema` adapter and `_schema_failure` keep `jsonschema`'s `check_schema` as a backstop that
no swept call reaches. Still apart (not this row): `{"pattern": "\\N{NO SUCH NAME}"}` (1 call):
Python's `re` refuses an unknown character name, Node's translator has no Unicode name table and
reads any `\N{...}` (the pattern engine's row, `pyRePatternError`). A `format` the metaschema
asserts through a checker the Python environment may install (`uri`, `uri-reference` need
`rfc3987`, not installed here) is a per-environment difference of the Python package, not checked.
Enforced by 21 `check_schema/<shape> (F18: one sentence since J103-D6)` rows and 13
`check_schema/gated: ...` rows of `--suite validate`. Red proof over 49af07b2: 35 failures (20 word
cases, 13 gated word cases, the two bit cases). CHANGELOG *Changed (Python)* 230, migration row
230; *Changed (npm)* 106.

**F4 (iii): what draft 4 lets through and the engine meets lazily.** Was: `{"$ref": 3}` and a
`patternProperties` key `re` cannot compile pass draft 4's schema check (its metaschema has no
`$ref` and no `format: regex` on those keys), and when an instance reached them Node raised
`PyJsonSchemaUnsupported` (`refValue`, `compilePyPattern`) while Python raised
`AttributeError: 'int' object has no attribute 'startswith'` (from `referencing`) and a raw
`re.error` (3 of J103-D6's swept `schema_error` calls; `validate.mjs` `ENGINE_LAZY` named the
first). Python moved: the draft-4 validator's `$ref` is `contract.py`'s `_draft4_ref`, which raises
`schemacheck.refNotStringSentence` (the sentence, now written once, that Node's `refValue` raises)
before delegating to `jsonschema`'s `ref`; and `_BoundedRe.search` checks the pattern with
`_re_pattern_error` before the search and raises `patternNotRegexSentence`, as Node's
`compilePyPattern` does. Both stay lazy on both runtimes: an unreached `$ref` or an unmet key still
answers (a decision: refusing them eagerly would move answers on both runtimes for schemas that
validate today). Node's answers did not move. `ENGINE_LAZY` is empty. Enforced by 13
`check_schema/lazy under draft 4: ...` rows of `--suite validate` and the gated row's words. Red
proof over 49af07b2: 11 failures (the 10 reached rows and the gated word case). CHANGELOG *Changed
(Python)* 231, migration row 231.

**F4 (iv): a `$ref` cycle.** Was: `{"$ref": "#"}` (9 of J103-D6's swept `schema_error` calls)
recursed until the host stopped it: Python `RecursionError`, Node `RangeError`, both escaping a
public call. Now both answer one sentence, `schemacheck.refCycleSentence` (written once), as
`PyJsonSchemaRefusal`: Python's `_schema_failure` catches `RecursionError`, Node's `schemaFailure`
catches only V8's stack overflow (`RangeError` with `Maximum call stack size exceeded`; any other
`RangeError` escapes). The catch is at the engine's boundary, not a static cycle check, so a cycle
no instance reaches (`{"anyOf": [true, {"$ref": "#"}]}`) still answers as before on both, and no
answer outside the cycle moved. Measured limit: the sentence also covers a finite schema nested
past either host's stack; where the two hosts' depths differ that was, and stays, a difference of
the bit (not swept here). Enforced by 13 `schema_error/$ref cycle: ...` rows of `--suite validate`.
Red proof over 49af07b2: 11 failures (the two never-reached rows agree there). CHANGELOG *Changed
(Python)* 232, migration row 232; *Changed (npm)* 107.

**Row 1 (the driver's): `with_suffix` on a path with an empty name.** Was: `pyWithSuffix` returned
the path unchanged for `''`, `.`, `/`, `//` and every spelling of them (87 of J103-D8's 291,041
path-algebra calls), where CPython 3.12 raises `ValueError: PurePosixPath('/') has an empty name`.
Python is the reference; Node moved: `pyWithSuffix` and `winWithSuffix` throw `PyBuiltinValueError`
with CPython's sentence (the path's `as_posix()` in the flavour's `repr`). `pyfs.ts` now imports
from `pyjson.ts`, which imports it back; the class is only read at call time. Enforced by `--suite
store` `with_suffix on a path with an empty name raises ValueError (J103-DX)` (the differential case
and a literal per side, both flavours) and an npm test in `store.test.mjs`. Red proof over
49af07b2: 2 store failures, 1 npm failure. The exhaustive path-algebra sweep now differs in 0 of
291,041 calls. CHANGELOG *Changed (npm)* 108.

**Row 2 (the driver's): a store at the filesystem root, and reads that made directories.** Was: the
memory CLI's read commands opened the store with `create=True`, so `status --store /` ran the
store's `mkdir`: Python `memory store is not writable: /: Read-only file system; ...` and Node
`memory store could not be created: /; ...` (32 of J103-D8's product-sweep calls: `status`, `list`,
`candidates`, `archived` at `/`, `//` and their spellings). Two causes, both fixed. (a) Reads made
directories: both CLIs (`memory/__main__.py` `_READS`, `memory/cli.ts` `READS`) now open the store
with `create=False` for `status`, `list`, `lint`, `archived` and `candidates` without `--apply`, so
a read makes nothing and an absent store reads as empty (both moved; 48 sweep answers a side now
`exit 0`). (b) The two mkdirs reported different errnos: Node's `pyMkdirParents` was one recursive
`mkdirSync`, which at `/` on macOS stats the missing `/facts` and reports ENOENT where
`os.mkdir('/facts')` is EROFS; it is now CPython 3.12's `Path.mkdir(parents=True, exist_ok=True)`,
one `mkdir` at a time (Node moved), so a write at `/` is `memory store is not writable: /:
Read-only file system; ...` on both. One more swept answer moved on both sides, identically: the
sweep's `shiftwork status '~//'` read a `~` directory in its cwd that the old reads had created
(`[Errno 21] Is a directory` before, `[Errno 2] No such file or directory` now). Enforced by
`--suite memorycli` `reads of a store that is not there make no directory (J103-DX)`, `a store at
the filesystem root: a read answers, a write is one sentence (J103-DX)` and a literal for each; the
write at `/` runs only where `/` is not writable by the user (withheld with a note otherwise). Red
proof over 49af07b2: 3 failures. CHANGELOG *Changed (Python)* 233, migration row 233; *Changed
(npm)* 109.

**F5: `pyAdd` with a str or list on the left.** Was: `pyAdd` (the generated code's `a + b`,
`contractseams.ts`) raised CPython's `can only concatenate str (not "int") to str` only for a number
on the right, and for a list only when the right was not `null`; `None`, a list or a dict on the
right of a str, and `None` on the right of a list, were `unsupported operand type(s) for +: ...`
(77 of J103-DR's 2,325 grid calls). Node moved: a str or a list on the left with anything but its
own kind on the right is `can only concatenate <str|list> (not "<type>") to <str|list>`, as CPython
says; the grid differs in 0 calls now. No CHANGELOG row: `pyAdd` is not in the npm package's
exports, and its two callers (`contractrender.ts`, `documentManifest`) add integers, so no public
answer moved. Enforced by 109 `J99-1 validate::py_add/...` specs of `--suite validate` (the four
left sides that reach the branch against the grid's 25 values, and three controls), each pinned as
a literal per side. Red proof over 49af07b2: 40 failures (20 specs, differential and Node literal).

**F6: npm 91's EACCES move, pinned.** J103-D3 moved a Node loader over a directory it cannot search
from `<kind> asset not found` to CPython's `PermissionError: [Errno 13] Permission denied:
'<path>'`, and nothing enforced it. Now three `J99-1 validate::... tools/ unsearchable (chmod 000)`
specs of `--suite validate` (`load_tool_asset('t')`, `load_tool('t')`, `load_tool_asset('absent')`
over a pack whose `tools/` is mode 000) compare the two runtimes and pin each side; POSIX and not
root only (withheld with a note otherwise), and the mode is restored in a `finally`. No answer
moved. Red proof: a mutation of the 49af07b2 mirror's built `assets.js` (`pyExists` swallowing the
error, as Node's `existsSync` did before J103-D3) reddens 6 cases (the 3 specs' differential and
Node literal).

**Row 3 (the driver's): validate-small.** Was: J103-D6 measured validate-small +18% pure, +6%
compiled, from its compiled schema pre-checks. Measured here (pure, `schema_error('{"a": 1}',
{"type": "object", "required": ["a"]})`, best of 7 over 3,000 calls): the whole call 0.115 ms, of
which the pre-checks (`prepare_schema`: dialect, pre-scans, compiled check) 0.005 ms and
`jsonschema`'s `check_schema`, which `_schema_failure` still ran as a backstop, 0.084 ms; the
validation itself 0.003 ms. Since F4 (ii) the backstop refuses nothing the compiled check passes
(0 of the 3,937 corpus schemas that pass it), so it is removed from `_schema_failure` (the
`check_schema` adapter `shiftwork` uses keeps it). validate-small, best of 7, interleaved, against
the 49af07b2 mirror: pure 0.117 -> 0.012 ms, validate-small-fail 1.748 -> 1.633 ms, validate-large
34.848 -> 33.886 ms; Node unchanged (0.005 ms). The compiled numbers are in the final gate's perf
table. The one answer that can move is per-environment: a `format` an installed checker asserts
(`rfc3987`), which Node never checks. Enforced by
`test_contract_refs.py::test_schema_error_runs_no_metaschema_backstop` (a `check_schema` that
raises is never reached; red over 49af07b2). CHANGELOG *Changed (Python)* 234, migration row 234.

### J103-DM: job D after release/1.0.0 (#351, jobs C, A and B) is merged in

**The merge** (14097e6c into b9e67cfe). Every conflict kept both sides' behaviour; `_generated/` was
regenerated with the five commands above (`jsondepth.ts` joins the G1 call, which also compiles
`assets.ts`, `contract.ts` and `shiftwork.ts`, its importers). Two of job A's answers had to be
carried into modules job D compiles, and ts2py constructs no `SyntaxError`: J103-AY's refusals of a
tool manifest (`loadToolAsset`) and a model output (`extractJson` / `schemaError`) nested past
`PARSE_JSON_DEPTH` are thrown as `PyBuiltinValueError` (the class C10 gave `extract_json`'s other
refusal: CPython's builtin `ValueError` on Python, a `PyValueError` named `ValueError` on Node), and
`shiftwork.ts`'s `accountingSchema` holds it as the reference's `except ValueError` does. Python's
answers are job A's; Node's class names moved (CHANGELOG *Changed (npm)* 320). One
`resolveImplicitTag` adapter row serves both compiled callers (`contractdoc.ts`, J103-D4;
`grantconfig.ts`, J103-B2), where the union held two and ts2py refused the host file.

**A3, deep nesting: one refusal on every JSON loader.** Was, on 14097e6c: `load_tool_asset` /
`load_tool` refused a tool asset nested past 512 levels (J103-AY), `load_schema` read it to the
interpreter's depth (Python `RecursionError`, Node `RangeError` at 100,000 levels); on the merge
commit `load_tool` read it again (J103-D3's generated `loadTool` does not go through
`loadToolAsset`). Now `decodeAsset` refuses past `PARSE_JSON_DEPTH` for every JSON loader, before
parsing, as `ValueError: <kind> asset <path> is nested too deeply (more than 512 levels), so this
refuses to read it`, on pure, compiled and Node. CHANGELOG *Changed (Python)* 235, *Changed (npm)*
320; migration row 235.

**F4 (i): one name for a JSON text that is not JSON.** Was (J103-DX's report, not landed there: the
npm numbers had run out): the same CPython sentence under three class names, `JSONDecodeError` on
Python, `PyJSONDecodeError` from Node's `pyjson` / `extractJson`, and `SyntaxError` from Node's asset
loaders (the name `shiftwork.ts`'s `accountingSchema` read to answer `ACCOUNTING_SHAPE_UNREADABLE`);
J103-DX's sweeps counted 60 `extract_json` calls and J103-D3's 144 asset calls apart by that name
alone. Now `PyJSONDecodeError`'s `name` is `JSONDecodeError` (and the adapter class's, which the
compiled code reads), the loaders keep it, and `accountingSchema` holds the class
(`instanceof PyJSONDecodeError`), not a name. Node moved; Python's answers do not (its public
surfaces raise `json.JSONDecodeError` itself). The A3 pins (bom, broken, trailing, empty) are
enforced equalities since. CHANGELOG *Changed (npm)* 321.

**The validate pins.** C9 and A3 leave `FAMILIES` (`tools/conformance/lib/g11_j99.mjs`); their 10
specs (`extract_json` / `schema_error` nested 100,000 levels; `load_tool_asset` / `load_tool` bom,
broken, deep; `load_schema` trailing, empty) are enforced equalities with both literals re-recorded
(`BANTAMKIT_J99_RECORD=1`): only those 10 of the 685 pins changed. `--suite validate`: 9788 cases,
0 failures, 0 UNRULED specs left.

**The llm-client pins: L11 and L5.** J103-A3 landed L11 (an API key no header can carry is refused
before sending, `BantamError: invalid API key: it must be non-empty printable ASCII (tabs allowed)
that does not end in a space or tab; nothing was sent`, no character of the key in any answer,
request or output; its own `L11:` cases in `suites/llm-client.mjs`), and J103-AY the response depth
(`BantamError: chat response is nested too deeply (more than 512 levels), so this refuses to read
it`), so after the merge both runtimes answered the 5 L11 specs and L5's one alike and the UNRULED
pins went stale. L11 and L5 leave `FAMILIES`; the 6 specs stay as enforced equalities, because they
add what A3's cases lack (the client run as a process against the stub, so the stub's own log shows
that no request was sent, and the keys `sk-ไทย` and ` sk `), and their literals were re-recorded:
only those 6 of the 685 pins changed, and no pin holds a key's character any more (5 old pins
quoted ` sk ` / `sk-abc\n` through `Illegal header value`). The client itself stays job G's.
`--suite llm-client`: 313 cases, 0 failures.


## job103 U: ts2py emitter facts and the known compiler gaps

### J103-U1 row 1: the two `Path.resolve()` errors pickle (migration row 630)

WAS: `_PyResolveRuntimeError` and `_PyResolveValueError` (`tools/ts2py-bantamkit/adapters.py`, the
`pyResolve` adapter's symlink-loop and embedded-NUL errors, J95-X) set `__module__ = "builtins"` and
a builtin `__qualname__` so a traceback reads `RuntimeError: ...`, and `pickle` (which finds a class
by those two names) refused them: `PicklingError: Can't pickle <class '_PyResolveRuntimeError'>:
it's not the same object as builtins.RuntimeError`. J103-DX gave `PyKeyError`, `PyTypeError` and
`PyBuiltinValueError` a `__reduce__` to the builtin and left these two. NOW: each reduces to the
builtin with the same `args`, so a pickled error comes back as `RuntimeError('m')` /
`ValueError('m')` with the same `str()`. Python moved (a pickle that raised now round-trips); Node
has no pickle. `runtime-py/tests/test_builtin_faced_pickle.py` ENUMERATES the classes instead of
listing them: every class a bantamkit module holds, and every subclass of the runtime's `_JsError`,
whose `__module__` says `builtins` but which is not that builtin (5 at 6d3e2252), round-trips
through `pickle` pure and under the compiled gate. Red on 6d3e2252: 2 failed (the two above), 4
passed. Not moved, recorded: these two set only `__qualname__`, so their own `repr()` still reads
`_PyResolveRuntimeError('m')` where the DX twins read `KeyError('m')`; the test compares `repr()`
only for classes whose `__name__` names the builtin.

### J103-U1 row 2: a Python object that reaches compiled code (the crossing rule and the guard)

WAS: `_js_get` (the vendored runtime) answered `undefined` for every property of a Python object
that is not a `dict`, `list`, `str`, `bytes`, exception, `_JsMap` / `_JsSet` or `_JsObject`: a
dataclass field (`Message.role`), a class attribute, an instance attribute, a `@property`. JS
reads the property, so the read mis-answered silently (J103-DR F8, `render_evidence` over
`client.Message`; J103-H1 met it with the drafters and crossed them as `_DrafterLink`). NOW: the
rule in SUBSET.md *Values* ("a hand-written Python object"): the shim converts at the crossing,
including a Python callable that may raise, which crosses as a link turning its `Exception` into a
`_JsError` (a generated `catch` re-raises anything JS could not have thrown, J103-H1). The runtime
refuses what slips through (`ts2py: reading 'k' of a <type> (a Python object that is not a value
of the subset) is outside the subset`; `k in o`: `ts2py: 'k' in a <type> (...) is outside the
subset`). Measured before the guard (instrumented scratch mirror over the seven suites that cross
objects and pytest): the branch saw `int` and `bool` only, `in`'s last branch nothing, so no
shipped answer moved; the `catch` re-raise branch saw 167 Python exceptions, 166 in
`_generated/docread.py` (106 from real archive inputs, UnicodeDecodeError of a non-UTF-8
`mimetype` re-raised past a handler that re-raises it anyway; 60 faults pytest injects) and 1 a
test's deliberate `RuntimeError('boom')` in `statusline.py`: none from a Python object crossing.
No emitter change; `_generated/` changes only in `_ts2py_runtime.py`.

### J103-U2: number facts from `typeof` guards and an exact BigInt accumulator (no answer moves)

WAS (J103-D7, J103-D9): `narrowings()` skipped `typeof x === 'number'` on purpose (`_js_is_number`
also admits an int past 2**53 and int and float subclasses, which the `num` fact excludes), so
`experiment.ts`'s `spent` paid about eight JS-semantics helper calls per figure (`_js_is_number`,
`_js_number_is_finite`, `_js_ge`, `_js_trunc`, `_js_bigint`, `_js_add` on the BigInt sum). D7's
rows stayed above target: spent pure 0.805 / compiled 0.306 ms (targets 0.429 / 0.286), experiment
0.954 / 0.368, rank 0.142 / 0.069. NOW: J103-D9's designs (a) and (b) (`tools/ts2py/RULES.md`,
*J103-U*, U2-1..U2-4; SUBSET.md *Types*): the guarded code is lowered three times, under
`type(x) is int` within +-2**53, under `type(x) is float`, and as before; under the first two the
helpers' own first answers are inline (`Number.isFinite`, `Number.isInteger`, `Math.trunc`,
`BigInt`, comparisons). A BigInt literal, `BigInt(<number>)` and `+` of two BigInts are an exact
`_JsBigInt` (the `big` fact, through the fixpoint), so the accumulator adds
`_JsBigInt(sum.value + value)`. An `else if` consequent is narrowed by its own test. No answer
moved: J103-D2..D6's sweeps, 65,735 calls a runtime, 0 differ pure and Node (one Node call reads the
asset directory of the tree it runs in: a git-ignored `runtime-ts/assets/` copy exists in the
worktree and not in the base tree; `runtime-ts/dist` is byte-identical). Changed generated
functions: `experiment.py` `_py_type_name`, `spent`, `_spent__typed` (the split); `queries.py`
`_doc_of_bytes`, `write_entries`, `_write_entries__typed` and `retention.py` `_prune_ledgers`,
`_archive_jobs` (`BigInt(<const int>)` inline); `factfile.py` `_well_formed_meta`,
`hookadapter.py` `_index_budget_from_args`, `_store_from_args`, `pyyaml.py` `_emit_node`,
`_emit_node__typed`, `schemacheck.py` `check_schema` (the `else if` narrowing). Generated code:
2,369,743 -> 2,370,928 bytes (54,178 -> 54,204 lines). No CHANGELOG or migration number used.

### J103-U3: dict-proven property reads and the finiteness fact (no answer moves)

WAS (J103-U2): every property read of a JSON row went through `_js_get` (its first branch is the
`dict` / `str` case, but the call itself cost more than the read), and `spent`'s float path paid
`_js_bigint(_js_trunc(value))` for each figure. Measured at e12ca7d1 (J103-D7's harness, best of
7, ms): experiment pure 0.686 / compiled 0.343 (targets 0.537 / 0.358), rank 0.141 / 0.069
(0.099 / 0.066), spent 0.541 / 0.272 (0.429 / 0.286). NOW: J103-D9's designs (c) and (d)
(`tools/ts2py/RULES.md`, *J103-U*, U3-1..U3-4; SUBSET.md *Types*): a guard
`typeof x === 'object' && x !== null && !Array.isArray(x)` lowers the branch a `dict` takes first
under `type(x) is dict`, where `x.k` reads `(x["k"] if "k" in x else _JS_UNDEFINED)` (never for a
name `Object.prototype` holds); an object literal is a proven `dict`, through a hoisted callback's
returns, the list `.map` answers and a callback's element parameter (`rank`'s `keyed`); after
`if (!Number.isFinite(x)) return`, `BigInt(Math.trunc(x))` of an exact float is
`_JsBigInt(int(x))`. No answer moved: J103-D2..D6's sweeps, 65,735 calls a runtime, 0 differ pure
(e12ca7d1 against this tree), 0 differ compiled (a dev mypyc build of each), and on Node the one
known call that reads the asset directory of the tree it runs in (a git-ignored
`runtime-ts/assets/` copy in the worktree; `runtime-ts` is unchanged). After (ms): experiment
0.428 / 0.253, spent 0.299 / 0.181, both under target; rank 0.124 / 0.069 misses both: 80% of its
time is `.map`'s per-entry checks (`_subscriptable`, `Object.hasOwn` twice, `scoreValue`'s
`_js_number`, `_js_mul`, `_js_or_value`), and three reads an entry stay `_js_get` (`e.score`,
`x.e.id` twice), because an entry is not proven a `dict`. Generated code: 2,370,928 -> 2,388,249
bytes (54,204 -> 54,329 lines), 36 modules, 13 splits. No CHANGELOG or migration number used.

### J103-U4: constructors in Error subclasses, and `errors` generated (migration row 631)

WAS: a constructor in a class that extends Error was refused (`constructor in a class that extends
Error`; audit cause E1, 11 sites in the lanes ahead), so `errors.ts` (`constructor(message) {
super(message); this.name = new.target.name; }`) stayed out of the compile set and generated code
imported `BantamError` from the adapter module, where `_lazy_bantam_error` built a hybrid on
`_JsError` and the hand-written `bantamkit.client.BantamError(Exception)`. That hybrid constructed
as JS (one message, `String()`ed), so the eight generated subclasses did too, while the base and its
ten hand-written subclasses constructed as CPython. Measured on 3412429d (CPython 3.12.13, 19
classes x 7 argument shapes, pure and compiled): `AssetNotFound(None)` `str` `'null'`, `args`
`('null',)`; `BantamError(None)` `'None'`, `(None,)`; compiled code reading `name` / `message` of
a hand-written `BantamError` raised `ts2py: reading 'message' of a Python exception is outside the
subset`.

NOW: row 1 (`tools/ts2py/RULES.md`, *J103-U*, U4-1, U4-2): a constructor that opens with `super(...)`
lowers to the base's `__init__`, then the fields, then the rest (ES2022 order); `new.target.name`
is `_js_new_target_name(self)`; a `super` elsewhere, `this` before `super`, a returned value and
any other `new.target` are refused. Row 2 (U4-3; owner ruling 2026-12-12, design B): `errors.ts`
joins the G1-G8 call, unchanged; its `[[python_args]]` row (`tools/ts2py-bantamkit/ts2py.toml`)
makes `BantamError` a `_JsPyArgsError` whose `__init__` is `Exception.__init__(self, *args)` (and
`message`, `name` for compiled code), with v0.40's docstring; `bantamkit.client` imports it
(`client.py`: the class definition became the import). Python moved, Node did not (`errors.ts` is
unchanged). What moved for Python callers (migration row 631, CHANGELOG 631): the eight generated
subclasses construct as v0.40 did (`AssetNotFound(None)`: `'None'`, `(None,)`; `(5,)`; `('a', 'b')`
`str` `"('a', 'b')"`; `()`); every instance of the family carries `message` and `name`;
`BantamError.__module__` is `bantamkit._generated.errors`; its MRO holds `_JsPyArgsError`,
`_JsError`, `_JsObject`. Kept for the base and its ten hand-written subclasses, every shape:
`args`, `str()`, `repr()`, pickling, `issubclass`, `except BantamError` (`J103-U4` surface sweep:
0 of those fields moved). Generated modules: 66 -> 67 (`errors.py`); 13 generated modules import
`BantamError` from `.errors` instead of the adapter module.

### J103-UM1: the mixed sync/async mode, part 1 (no answer moves)

WAS (R1, owner 2026-12-11): every TypeScript `async function` is erased (`def`, `await e` is `e`),
and every form that runs work at once is refused. The only real concurrency in the tree is the MCP
prompt-sampling path (`mcp/server.ts:1311`, `:1327`), which Python bridges by hand with a thread
(`mcpserver.py`, `anyio.to_thread` / `from_thread`).

RULED (owner, 2026-12-12 ~13:00, the job U planner's six recommendations): the mode is chosen by
explicit host rows the compiler checks, never inferred; no Python public name becomes async;
`_js_run_sync` only at crossings the host names (`asyncio.run` with no loop running, a loop on a
worker thread when one runs); R1's text is amended to "async erasure by default; a function the
host file marks kept, because its TS runs work at once, is `async def` in Python, reached from
sync code only through a named boundary"; the first real use lands with job O's MCP handlers, job U
proves the mode on a fixture; the sequential lowering of `Promise.all` is not built.

NOW (J103-UM1; `tools/ts2py/RULES.md`, *UM1-1* to *UM1-4*; SUBSET.md, *Kept async functions and
boundaries*): the two host tables, the colouring checks (9 compile-time sentences, 5 host-file
errors), `async def` / `await` for kept functions, and `_js_run_sync` in the runtime. Proven on
`tools/ts2py/tests/fixtures/async_mixed/` (Node, pure Python and a mypyc build answer the same;
the Python-only checks cover the worker-thread path, context variables, re-entrancy and
`KeyboardInterrupt`). `tools/ts2py-bantamkit/ts2py.toml` has no row, so no bantamkit answer moved
and no migration or CHANGELOG number was used: the five regenerate commands change only
`_ts2py_runtime.py` (`_js_run_sync`, `_js_run_sync_cancel`). Left for J103-UM2: the concurrent
forms inside kept functions (eager tasks, `Promise.all` / `allSettled` / `race`, `.then`, async
arrows, `for await`); J103-UM3 / job O: the MCP path.

### J103-UM2: the mixed sync/async mode, part 2 (no answer moves)

WAS (J103-UM1): a kept function is `async def`, but every form that runs work at once (an
unawaited async call, `Promise.*`, `.then`, async arrows, `for await`) is refused in it as in an
erased function.

RULED (owner, 2026-12-12, mixed mode 6): the sequential lowering of `Promise.all` is not built;
inside kept functions the concurrent forms are real concurrency; in erased functions they stay
refused.

NOW (J103-UM2; RULES.md *UM2-1* to *UM2-6*; SUBSET.md *Concurrent forms in kept functions*): a
kept call held, combined or chained is an eager task; the kept functions that run work at once (or
share a task with one that does) await for real, one loop turn per JS job; the combinators, the
chain methods, async arrows (a `const`, a handler, a combinator's `.map` callback) and `for await`
lower to runtime helpers that take Node's turns. 13 new compile-time sentences, 1 new run-time
refusal; the concurrent forms' refusals in erased functions now carry the hint. `_js_run_sync`
now drains the tasks a kept call left running before it answers. Proven on
`tools/ts2py/tests/fixtures/async_concurrent/` (11 scenarios beside a ticker of 60 turns and with
none: Node, pure Python and a mypyc build log the same effects in the same order). No bantamkit
row, so no answer moved and no migration or CHANGELOG number was used: the regenerate commands
change only `_ts2py_runtime.py`.

Not the MCP sampling path: `mcp/server.ts:1311` and `:1327` are async arrows inside the sync
exported `buildServer`, handed to the MCP SDK (`setRequestHandler`) and to the erased
`renderSkillPropose`, which awaits the sampler from sync code. A crossing's private loop cannot
run `server.createMessage`, which needs the server's own loop and session; Python bridges it today
with anyio threads (`mcpserver.py`). J103-UM3 (below) adds the host-callback crossing for it.

Residual, by design (SUBSET.md): a timer that falls due while microtask work still runs wakes
earlier in Python (asyncio has no microtask queue of its own); at the crossing the leftover tasks
end before the sync caller continues (on Node after it resumes).

AMENDED (J103-UX, review F3; RULES.md *UX-2*): none of the three is left. The loop a kept body runs
on runs JS jobs first (timers, I/O events and thread-handed callbacks wait behind ready jobs); work
left running at a crossing, and a promise `const` a throw leaves pending or rejected, are refused
at run time. No bantamkit row uses these forms, so no answer moved.

AMENDED AGAIN (J103-UX3, review 2; RULES.md *UX3-1* to *UX3-9*). Only the loop a crossing makes runs
JS jobs first by wrapping its callbacks; a HOST's loop (the MCP server's, any loop a host callback
is awaited on) is never changed, and the kept side alone waits for its own jobs there (SUBSET.md *A
host's loop*, with the four limits that remain). Mixed mode runs on Python 3.11. A crossing that
awaits the Promise-callable it also hands to its kept chain awaits it (it used to pass the
coroutine on). The timeout idiom `Promise.race([work(), wait(ms)])` answers as Node at a crossing
(the timer adapter is cancelled); a promise left pending by a caught throw is refused only if it
rejects or is still running when the crossing answers. A sync wrapper called on a running loop's
thread whose kept body waits on that loop is refused after 10 s instead of hanging: call such a
wrapper through `asyncio.to_thread`. For job O: nothing to change in a row; an adapter that starts
tasks for kept code takes `_js_eager_factory` from the runtime module. No bantamkit row uses these
forms, so no generated product module moved (only the emitted runtime and `errors.py`).

### J103-UM3: host callbacks, the mixed mode's first use on a fixture (no answer moves)

WAS (J103-UM2): the compiler could not take the two real concurrent sites, async arrows
registered from the sync `buildServer` and run later by the MCP SDK on its own loop, one of which
awaits `server.createMessage` (which needs that loop and the session). Python bridges them by hand
(`mcpserver.py:2425-2432`: the sync `skillpropose.render` in `anyio.to_thread.run_sync`, its
sampler calling back with `anyio.from_thread.run(_sample, ...)`, `_sample` at :1028).

RULED (owner, 2026-12-12 ~13:00, mixed mode 1-6, and "finish the compiler": mixed mode follows
what the TypeScript writes): explicit, compiler-checked host rows; 0 Python public names async;
`_js_run_sync` only at named crossings; R1 amended ("async erasure by default; a function the host
file marks kept, because its TS runs work at once, is `async def` in Python, reached from sync code
only through a named boundary"); the first real use lands with job O's MCP handlers and job U
proves the mode on a fixture; no sequential `Promise.all`. Python public names ruled async:
none, so row 2 of J103-UM3 (shims, migration rows) has nothing to do.

NOW (J103-UM3; `tools/ts2py/RULES.md` *UM3-1* to *UM3-5*; SUBSET.md *Host callbacks*): the third
crossing kind, `[[async_callback]]` (a registration adapter's parameter): the async arrow handed
there is a nested `async def`, handed over unstarted and awaited by the host on its own loop;
inside it, and in the kept chain below it, every `await` is a real one on that loop; an async arrow
a `const` holds for a callback (`sample`) is an `async def` too, read only where a kept call takes
it; a kept function awaiting a call through a Promise-callable binding awaits it for real (it may
hold an `async def`, or a boundary caller's plain function). 5 new compile-time sentences, 4
host-file errors. Job O has NOT generated the MCP handlers (`tools/conformance/suites/ts2py.mjs`
names no `mcp/server.ts`), so per the brief nothing under `mcp/` and nothing in `mcpserver.py`
moved: the proof is `tools/ts2py/tests/fixtures/async_callback/` (`tests/j103_um3.rs`), shaped as
the sampling path (a sync exported `buildServer` holding `sample`, a prompt handler awaiting a kept
`render` that hands `sample` to a kept `draft`, a second handler), against a host played by `io.ts`
on Node and `adapters.py` on Python. `tools/ts2py-bantamkit/ts2py.toml` has no row, so the five
regenerate commands rewrite `_generated/` byte for byte (not even the runtime moved: the
crossing needed no new helper), and no migration or CHANGELOG number was used.

Per site (`J103-U-AUDIT.md` section 5, the 19 refused async forms of the not-yet-compiled
modules), the kind each takes under the mixed mode:

| # | site | form | lane | kind under the mixed mode |
|---|---|---|---|---|
| 1 | `cli.ts:932` | `await Promise.all([import(...), import(...)])` | O2 | entry code, per runtime (a lazy load; the sequential lowering is not built, mixed mode 6) |
| 2 | `cli.ts:945` | `new Promise` resolved on transport close | O2 | entry code, per runtime |
| 3 | `cli.ts:947` | `void wire.close()` in an event callback | O2 | entry code, per runtime |
| 4 | `client.ts:210` | the backoff `sleep` seam (`new Promise` over `setTimeout`) | G | erased: a `promise = true` adapter row (PLAN G1) |
| 5 | `client.ts:217` | `new Promise` over `http(s).request` | G | erased: the transport `post` adapter row (one request per call) |
| 6 | `hookshell.ts:20` | `for await` over `process.stdin` | H3 | per runtime (owner ruling Q2: the stdin shells stay hand-written); compiled, it would be an erased adapter reading stdin |
| 7 | `hookshell.ts:45` | `await import(...)` | H3 | per runtime (a lazy load) |
| 8 | `mcp/server.ts:1311` | async arrow `sample` awaiting `server.createMessage` | O2 | **host callback** kind: a `const` async arrow held for a callback, awaiting a KEPT adapter (`createMessage` behind a `promise = true` function adapter whose Python is an `async def` on the session) |
| 9 | `mcp/server.ts:1327` | async arrow handed to `setRequestHandler(GetPromptRequestSchema, ...)` | O2 | **host callback** on an `[[async_callback]]` registration adapter (the SDK call behind a function adapter); its chain must be kept (below) |
| 10 | `mcp/transport.ts:177` | `send` returns `this.write(...)` un-awaited | O4 | erased with `return await`, or the per-runtime transport (O4 decides) |
| 11 | `mcp/transport.ts:182` | `new Promise` around a stream write | O4 | per-runtime transport (event-driven I/O) |
| 12-13 | `selfupdate.ts:482` | `options.fetch ?? fetchIndex` | H3 | erased: an `if` over the option |
| 14-16 | `skillpropose.ts:113,177,226` | the sampler passed as a value | H2 | erased for the sync API (J103-CX lets it reach a Promise-callable parameter); on the MCP path kept with the chain (below) |
| 17-19 | `skillpropose.ts:345,358,363` | `return approveX(...)` un-awaited | H2 | erased with `return await`; kept rows when the chain is kept |

What job O must do to generate the MCP handlers on this mode:

1. Put the SDK's calls behind FUNCTION adapters of an uncompiled per-runtime module (registration
   methods are outside the subset): a registration function taking the handler (an adapter row of
   kind `function` plus an `[[async_callback]]` row on its handler parameter) and `createMessage`
   (a `promise = true` function row plus an `[[async_kept]]` row; its Python an `async def` that
   reaches the request's session, e.g. through a context variable the Python registration adapter
   sets before it awaits the handler).
2. `sample` stays a `const` async arrow in `buildServer`, the handler an inline async arrow: both
   compile as they are written.
3. Mark the drafter chain kept from the handler down to `this.send(...)`, each exported link
   with `public` (J103-UM5, owner ruling 2026-12-13: a kept export lives under the private Python
   name `_js_kept_<name>`, and its row says what the Python public name is; SUBSET.md, *Kept
   exports*). The rows, in ONE host file:
   - `skillpropose.ts` `render` (imported by `mcp/server.ts` as `renderSkillPropose`):
     `[[async_kept]] name = "render"`, `public = "boundary"`. Python's `render` stays the sync
     `def` it is today, generated over the kept body; a sync Python caller's sampler (a plain
     function) or an `async def` both work through it.
   - `approveProposal`, `approveTune`, `approveSplit` (private): `[[async_kept]]` rows with no
     `public`; their un-awaited `return approveX(...)` (`skillpropose.ts:345,358,363`) become
     `return await approveX(...)`.
   - `skilldraft.ts` `draft` and `improve`: `[[async_kept]]`, `public = "boundary"`.
   - `SamplingDrafter.ask` and `EndpointDrafter.ask`: `[[async_kept]] name = "Class.ask"`,
     `public = "boundary"`. `HostAgentDrafter` takes no row (it has no `ask`; the walk's
     `instanceof` check is unchanged). The exported `Drafter` interface stays as it is: the walk's
     `await d.ask(...)` is a kept call because every class of the compile call that declares
     `ask` keeps it (if another class of the call declares an `ask`, the compiler names the call:
     give that method a row too, or another name).
   - Every other compiled function that awaits one of these names (`skillmine.ts:100,131`,
     `skillinstall.ts:200`, the CLI paths) is an erased caller: the compiler refuses each with
     UM1's sentence naming the module, and each takes an `[[async_boundary]]` row (a sync `def`
     crossing once, as Python does today) or, when its own TypeScript runs work at once, a kept
     row.
4. What the TypeScript must change (small, and Node's answers do not move):
   - `SamplingDrafter`'s sampler is a parameter property (`constructor(readonly send ...)`,
     `skilldraft.ts:50`), which is not lowered as a field: declare the field and assign it in the
     constructor (`readonly send: Sampler | null; constructor(send) { this.send = send; }`). It is
     then a *held* field: only the class's kept methods read it. The held-field check is by member
     name over the compile call, so no other code of the call may read a member named `send` as a
     value (rename the field if one does).
   - The approves hand the sampler to `defaultChain(sampler, true)` (`skillpropose.ts:113,177,226`),
     a sync exported function: a kept body may hand a Promise-callable only to a kept call or to a
     constructor that holds it (UM3-4, UM4-4), so the approves build the chain themselves (`new
     SamplingDrafter(sampler)`, the endpoint when configured, `new HostAgentDrafter()`), as the
     fixture's `approveProposal` does. `defaultChain` stays exported and sync for its other
     callers. (A pass-through rule for a sync function that only hands the parameter to such a
     constructor is not built: J103-UM5's report names it for the owner.)
   - `EndpointDrafter.ask` awaits `client.ts`'s `OpenAICompatible.chat`, a public method of an
     exported class: `[[async_kept]] name = "OpenAICompatible.chat"`, `public = "boundary"`. Its
     `post` is job G's transport adapter (an adapter class method with an `[[async_kept]]` row and
     an `async def` in the adapter module, or a `promise = true` function adapter with one), and
     its `this.sleep(...)`, a Promise-callable field set from `options.sleep ?? ...` and so no
     held field, becomes a kept function adapter or a field assigned from a constructor parameter.
     The fixture proves the shape on `EndpointDrafter` over an adapter class's kept `complete`;
     `chat`'s retry loop itself is job O's to prove.
   - `sample` (`mcp/server.ts:1311`) and the GetPrompt handler (`:1327`): as item 2 (a held arrow
     and an `[[async_callback]]` handler); `createMessage` a kept function adapter (item 1). The
     handler's `await renderSkillPropose(...)` is a real await of `skillpropose`'s private kept
     body, so the whole chain down to `createMessage` runs on the host's loop.
5. The three modules (`mcp/server.ts` -> `skillpropose.ts` -> `skilldraft.ts`) compile in ONE call
   or in several. In one call each importer imports the private name itself. Across calls the
   importing call reaches a kept export through an adapter row (`promise = true`; its Python an
   `async def` in the adapter module that awaits the exporter's `_js_kept_<name>`), an exported
   class through an adapter class row listing its kept methods, and the same host file's
   `[[async_kept]]` rows serve every call (a kept row's `module` is the end of the adapter row's).
   A call whose host file lacks the row is refused for a function (`adapter <name> of <module>:
   the adapter module defines async def ... and no async_kept row names it`); for a class it
   reaches the public sync wrapper by an erased call, which answers the same.
6. Python's public names do not move: `skilldraft.draft`, `skilldraft.improve`,
   `skillpropose.render`, `SamplingDrafter.ask` and `EndpointDrafter.ask` stay sync `def`s with
   today's signatures, now generated (no migration row for the names). A hand-written Python
   subclass that overrides `ask` with a `def` (a test double) still answers the walk: the kept
   call takes the override's plain answer as JS's `await` takes a value that is no promise. A
   Python caller already on an event loop that must not block it awaits `_js_kept_<name>` from
   its own `async def`; called from such a loop, a sync public name runs the chain on a worker
   thread's own loop and blocks the caller's loop meanwhile (SUBSET.md, *Kept exports*, the cost
   table: about 0.12-0.22 ms per call against 0.014-0.061 ms for the kept body on the loop).

