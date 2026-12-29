# bantamkit

Layer discipline is strict: a change lives in exactly one layer
(docs/architecture.md). Run the suite from the repo venv. A fresh clone or
worktree has none, and a venv borrowed from another checkout tests THAT
checkout's source, so make this tree's own first (docs/install.md):
Provision the pinned Crabpot inputs (docs/porting.md), then run
`python3 tools/crabpot/build-python.py && python3 -m venv .venv && .venv/bin/pip install -e "runtime-py[dev,mcp]"`.
That resolves the `mcp` SDK inside the bound runtime-py/pyproject.toml declares,
which is upper-capped on purpose: `runtime-py/src/bantamkit/mcpstdio.py` reaches four
private SDK names, and a new minor must be rerun against `--suite wire` before the
cap moves (the comment above the bound names them).
Then `.venv/bin/python -m pytest runtime-py/tests -q` and keep
`.venv/bin/ruff check runtime-py tools` clean. Every conformance gate below
runs the Node build, which a fresh tree also lacks:
`cd runtime-ts && npm ci && npm run build` first. That install takes `ex-workflow` and `octopick` from npm;
for the package sources `regen.py` reads, see `docs/porting.md`, *Packages*.

## Two runtimes, one surface — a feature lands in BOTH or it does not land

`runtime-py/` and `runtime-ts/` are two build targets of the same product. TypeScript is the canonical business logic; Python-specific packaging and native shims live in `tools/python-package/`, and Python tests live in `tests/python/`. They
share a memory store on disk, so a surface that exists in one and not the other is
not a gap in coverage — it is a way for the two to disagree about a user's data.

**Any new feature, flag, tool, error message, or behaviour MUST be implemented in
`runtime-ts/` and verified in both build targets in the same job.** Not "Python first, Node
later". Not "the port will catch up". Neither runtime is allowed to grow a surface
the other lacks.

This applies to all of it:

- a new CLI flag  →  both parsers, and it appears in both `-h` outputs
- a new MCP tool  →  both servers, same name, same input schema, same output shape
- a new error     →  both raise it, with the same sentence and the same exit code
- a new default   →  the same number on both sides, and the help text that prints it
- a bug fix that changes observable behaviour  →  fixed in both, not just where it was found

**A deliberate difference is allowed, and it costs three things:** a written reason
in `docs/porting.md`'s divergence table, a `ruling:` conformance case that pins the
wording, and — where the difference is a refusal rather than a spelling — a second
non-ruled case comparing the refusal bit, because a ruling only proves the two sides
still DIFFER, never that both still refuse.

**The gate is a conformance case, not a promise.** A feature is not ported because
someone wrote it twice; it is ported when `node tools/conformance/run.mjs --all`
compares the two answers and they match. Add the case in the same change as the
feature. Without one, the parity is a claim nobody can rerun.

Layer discipline still applies on top of this: the Python half and the Node half are
separate layers, so they are separate units of work — but they belong to the SAME
job, and that job is not done when only one of them has landed.

The rule exists because it was broken: `--assets-root` shipped in `runtime-ts` with
no Python counterpart, so a byte-identical `-h` would have had to leave a working
flag undocumented. Nothing failed, because nothing compared the two CLIs at all.

## Generated Python modules — edit the TypeScript, then regenerate

Every `.py` in `runtime-py/src/bantamkit/_generated/` is compiled from `runtime-ts/src` by
crabpot (a Rust compiler in its own repository, pinned by `tools/crabpot/pin.json`) and ignored by Git.
For one of those modules, edit the TypeScript, never `_generated/`, then regenerate from the
repository root with `python3 tools/crabpot/build-python.py` (`docs/porting.md`, *Generated modules*;
cargo is needed only for this, and `tools/crabpot/provision.sh` for an offline build). The modules
import the installed package `crabpot_runtime`; no runtime file is committed. A stale or
hand-edited file is refused by the byte compare in `node tools/conformance/run.mjs --suite crabpot`
and by `runtime-py/tests/test_crabpot_fresh.py`. The public Python name stays a hand-written shim in `tools/python-package/src/bantamkit/`
that is copied beside it (`bantamkit/memory/store.py` over `_generated/store.py`); an import crabpot does not
compile reaches Python only through a measured row in `tools/crabpot-bantamkit/crabpot.toml`.

Never edit or commit anything under `runtime-py/`, including its copied tests. Update the tracked inputs and rebuild. New business logic belongs only in TypeScript.

For a generated module, the "lands in both runtimes" rule above is met by regenerating — one
TypeScript change is both halves — plus a conformance case that compares the two answers, as
for any other feature. A shim or adapter change is still Python-side work and must keep the
two answers identical. The halves the port's first compiler could not compile because they `await` a drafter
(`skilldraft.ts`, `skillinstall.ts`, `skillmine.ts`, `skillpropose.ts`, over their generated
`*core` modules; #316 G6) stay hand-written in both runtimes for now, so a change there is
two-runtime work as above (`docs/porting.md`, *G6 as it stands*). Since J103-C1 (owner ruling R1,
2026-12-11) the compiler accepts `async` / `await` by erasure (crabpot's `docs/compiler/subset.md`
and `docs/compiler/async-model.md`); jobs G and H move `client.ts` and these halves onto it, and until they land the
halves are still hand-written. Erasure is the default of a mixed mode (R1 as amended, owner
2026-12-12; J103-UM1..UM5): a function or method an `[[async_kept]]` host row names is `async def`, reached
from sync code only through an `[[async_boundary]]` function, and an async arrow a host's
registration function awaits on its own loop is an `[[async_callback]]`; no Python public name
becomes async: a kept export's body is `_js_kept_<name>` and its row's `public` field says whether
the public name is a generated sync `def` (`"boundary"`) or absent (`"none"`) (owner ruling
2026-12-13). The hook's dispatch is generated
(`hookadapter.ts`, #316 G7); its process steps (`hookio.ts`: stdout, the compaction and dream
children, the update probe) are adapter rows, and its stdin shells (`hookshell.ts`,
`bantamkit/hookadapter.py`) stay hand-written in both runtimes (owner ruling Q2).

The compiled build is a gate too (#316 G4, J90-P7/P8): a change that reaches `_generated/` must keep
pytest and `--all` green with the mypyc extensions beside the `.py` files as well as on the pure
build (`docs/porting.md`, *The generated Python compiled with mypyc*; the wheels:
`docs/install.md`, *The wheel and the compiled build*; PyPI carries the pure wheel only).
`tools/release/compiled-gate.sh --python <py>` runs that gate in one command and checks `build_identity`
(`mypyc (141 compiled, 1 interpreted)` since 1.1.0, the workflow tools not counted; 64 since the switch to crabpot, J105; 58 since G9 J97-5; 23 at G4, 25 at G5, 36 at G6, 48 at G7, 50 at G8 J96-2, 51 at J96-3, 53 at J96-4, 55 at J97-2, 56 at J97-3, 57 at J97-4). A construct mypyc miscompiles while pure Python runs it right is
fixed in crabpot (its `docs/compiler/rules.md`), never by hand in `_generated/`; only the compiled
build shows it.

## Workflow orchestration policy

Any multi-unit orchestration — ≥2 planned units, or any
spec→plan→implement / bugfix / code-trace job that fans out agents — MUST
run its agent spawns through the workflow MCP tools (`docs/workflow.md`):

1. Plan once and open the job with `workflow_draft` (a dry run first, then
   `write: true`). The job lives in `.workflow/jobs/<job id>.json`. An open
   Shiftwork checkpoint is converted once with `workflow_draft` `from`.
2. Per unit: `workflow_next` → spawn the subagent with the returned brief
   verbatim → `workflow_complete` with the verdict, the handoff (lessons and
   what brought nothing, `[]` when none) and the usage (tokens, duration_ms,
   and the model actually used — the model choice is yours per role, never
   random, always logged; `job.models`, when given, is checked).
3. An open question is for the user: ask, then record the answer with
   `workflow_change` op `answer`. On result `stopped`, ask the user. When every
   unit is done or dropped (result `done`), close with `workflow_change` op
   `close`.

Exempt: one-off ad-hoc spawns (a single search or review with no plan
behind it) — no unit to record.
