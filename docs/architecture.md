# Architecture: the 5-layer model

bantamkit is organized into five layers plus a measurement harness. The
rule is strict and non-negotiable: **a change lives in exactly one layer.**
If a diff touches two layers, split it. The boundary test: can you change
one layer without touching the others — swap the verdict wording without
touching gate logic, swap a profile without touching prompts, swap the
server without touching anything?

The model was ratified after the cross-model sweep
([Eval → Cross-model results](eval.md#cross-model-results)) measured where
n=1 calibration had leaked: every cross-model failure clustered in
model-facing wording and parsing, while the mechanics underneath
transferred fine. The layer split makes that seam physical
(spec: `superpowers/specs/2026-08-10-layer-separation-design.md`).

## The layers

| layer | owns | lives in |
|---|---|---|
| **1 — Core** | deterministic mechanics, proven cross-model: agent loop, gate control flow, memory store, filegraph ledger/cache, token accounting, dependency-graph batching | `agent.py`, `memory/` (most of it compiled from TypeScript into `_generated/`: [Generated modules](#generated-modules-where-they-sit)), `storage/` (the lock, the log segment, the hot and cold indexes, retention and the tiers: every module a shim over `_generated/`), `filegraph.py`, gate mechanics in `critique.py` / `structured.py`, `textutil.py`, `workplan.ts` (the Kahn batcher: pure computation over the nodes it is handed — `workplan.ts` imports nothing, and the Python compiled from it, `_generated/workplan.py`, imports only `_ts2py_runtime`; the shim `workplan.py` adds `typing.Any`. Read off the files rather than asserted by a gate; see the note below) |
| **2 — Contract** | everything the model reads or writes: instruction/feedback/evidence wording (data) + outbound parsing (code) | `contract.py` + `assets/contracts/`; rubrics, skills, tool schemas in `assets/` |
| **3 — Transport** | wire protocol, retries, timeouts, (future) server capability detection | `client.py` |
| **4 — Policy/Profile** | tunables as named data: turn budgets, retry caps, evidence budgets | `profile.py` + `assets/profiles/` |
| **5 — Composition** | user-owned recipes: `Agent.use(...)`, eval configs (`lean`/`full` are named compositions), the MCP server | `mcpserver.py`, `eventlog.py` (the MCP event log — a deployment diagnostic, off unless an operator asks for it: [eventlog.md](eventlog.md)), `mcpreport.py` (the read-only analyst over that log and the host's: [mcpreport.md](mcpreport.md)), `shiftwork.py` (the shift-work surface: a shim over `_generated/shiftwork.py` and `_generated/shiftworkcore.py`; none of it imports `mcp`, only `mcpserver.py` does), `examples/`, eval config wiring |

**Measurement** is not a product layer — it is the boundary keeper:
`evalrun.py` produces the evidence, the claims-transfer table in the eval
docs is the regression test that contract hasn't leaked into core, and
`tests/test_layers.py` enforces the boundary mechanically (golden
byte-identity for every contract string, core-purity scan, import
direction, profile-value guard). New primitives must measure uplift on
more than one model before promotion.

## Generated modules: where they sit

Part of runtime-py is not hand-written. The TypeScript in `runtime-ts/src` is the one source
for these modules, and `tools/ts2py` (a Rust compiler built on oxc; its subset is
`tools/ts2py/SUBSET.md`, its rules `tools/ts2py/RULES.md`) compiles them into
`runtime-py/src/bantamkit/_generated/`, where they are committed:

| generated module | TypeScript source | layer | Python shim (the public name) |
|---|---|---|---|
| `workplan.py` | `workplan.ts` | 1 — Core | `bantamkit/workplan.py` |
| `pyyaml.py`, `factfile.py` | `memory/pyyaml.ts`, `memory/factfile.ts` | 1 — Core | `bantamkit/memory/factcodec.py` |
| `store.py`, `native.py`, `retrieval.py`, `usage.py`, `queries.py`, `layers.py`, `grantconfig.py` (J103-B2; read through `layers.py`), `dream.py`, `component.py`, `skills.py` (#316 G6) | `memory/*.ts`, same names | 1 — Core | `bantamkit/memory/<name>.py` |
| `pricing.py`, `tokenledger.py`, `jobbudget.py` | `pricing.ts`, `tokenledger.ts`, `jobbudget.ts` | 1 — Core (token accounting) | `bantamkit/<name>.py` |
| `logsegment.py` | `storage/logsegment.ts` | 1 — Core | `bantamkit/storage/logsegment.py` |
| `lock.py`, `hotindex.py`, `nativefact.py` (J103-B1), `coldindex.py`, `retention.py`, `tiers.py` | `storage/*.ts`, same names | 1 — Core (the storage layer, #204) | `bantamkit/storage/<name>.py` |
| `index.py` | `storage/index.ts` (the re-export table) | 1 — Core | none: `bantamkit/storage/__init__.py` stays the hand-written package file over the shims |
| `eventlog.py` | `eventlog.ts` | 5 — Composition | `bantamkit/eventlog.py` |
| `shiftworkcore.py`, `shiftwork.py` | `shiftworkcore.ts` (the judgements over a checkpoint already read), `shiftwork.ts` (the read, the ledger, the lock, the relay probe, `clock_in`, `clock_out`, `status`, `plan_batches`, the draft's write; #316 G5) | 5 — Composition | `bantamkit/shiftwork.py`: signatures, constants, the tag boundary between native values and the generated code's tagged ones, and the `time` attribute that stamps every ledger line |
| `experiment.py` | `experiment.ts`: a shift-work experiment's pure half (`fullSha`, `scoreValue`, `rank`, `spent`, `CANDIDATE_DIMENSIONS`; #316 G11, J103-D2), compiled in the call `shiftworkcore.ts` and `shiftwork.ts` import it from | 1 — Core (pure functions over values already read; `shiftwork` calls it) | `bantamkit/experiment.py`: the public names and their Python types (a score a `float`, a spend an `int`, the dimensions a tuple) |
| `assets.py` | `assets.ts`: the asset pack's root and loaders (`assetsRoot`, `loadTool`, `loadToolAsset`, `loadSchema`, `loadSkill`, `loadLang`, `AssetNotFound`; #316 G11, J103-D3); the two directories the installed package's own file names are adapter rows over `assetsseams.ts` (each registry installs its own package) | 2 — Contract (reads the pack `assets/` holds) | `bantamkit/assets.py`: the root as a `pathlib.Path`, a `Tool` from `load_tool`, and CPython's `JSONDecodeError` / `UnicodeDecodeError` classes |
| `skillfile.py`, `skillhost.py`, `skillaudit.py`, `skilllabel.py`, `skillpromote.py`, `skillreport.py` | `skillfile.ts`, `skillhost.ts`, `skillaudit.ts`, `skilllabel.ts`, `skillpromote.ts`, `skillreport.ts` (#316 G6) | the layer of the hand-written module each replaced; generation moved none (`skillaudit.py` is one of `test_layers.py`'s core modules) | `bantamkit/<name>.py` (`skilllabel` through `bantamkit/skillmine.py`) |
| `skilldraftcore.py`, `skillinstallcore.py`, `skillminecore.py`, `skillproposecore.py` | `skilldraftcore.ts`, `skillinstallcore.ts`, `skillminecore.ts`, `skillproposecore.ts`: the synchronous half of `skilldraft.ts`, `skillinstall.ts`, `skillmine.ts` and `skillpropose.ts`, which re-export it and keep, uncompiled, the half that awaits a drafter (#316 G6) | as the row above | `bantamkit/skilldraft.py`, `skillinstall.py`, `skillmine.py`, `skillpropose.py`; each also keeps that awaiting half hand-written in Python (`docs/porting.md`, *G6 as it stands*) |
| `statusline.py` | `statusline.ts`: the `--statusline` line (#316 G7) | 5 — Composition (beside `mcpreport.py`; it imports the generated `mcpreport`'s `resolve_event_log_path`, an adapter row to the hand-written one until J97-3) | `bantamkit/statusline.py` |
| `log.py`, `context.py` | `touch/log.ts` (the touch log: append, bound and fold, tail, the seq counter, `useNames`), `touch/context.ts` (the window, the context weights, the via admission; #316 G7) | 1 — Core (the touch graph is core, #200 T200-9), as the hand-written `touch/` modules they replaced | `bantamkit/touch/log.py`, `bantamkit/touch/context.py` (`AGENT_ID` and `VIA_ON` stay there) |
| `refs.py`, `summary.py` | `touch/refs.ts` (path references in fact text, `FileSet`, `resolveRef`, `shortestSuffix`), `touch/summary.ts` (the SessionStart edit summaries; #316 G7) | 1 — Core, as the hand-written `touch/` modules they replaced | `bantamkit/touch/refs.py`, `bantamkit/touch/summary.py` |
| `replynative.py` | `replynative.ts`: reply-native's mode, frame, classify, plan and status line (#316 G7) | the layer of the hand-written module it replaced | `bantamkit/replynative.py` (`Mode`, `Plan`) |
| `repo.py`, `bashturn.py` | `touch/repo.ts` (the repository a hook runs in, `relPath`, `git`, the git probe, `headPrint`), `touch/bashturn.ts` (the per-turn `git status` snapshot; #316 G7) | 1 — Core, as the hand-written `touch/` modules they replaced | `bantamkit/touch/repo.py` (`Repo`), `bantamkit/touch/bashturn.py` (`changed`, `save_turn`, `load_turn` stay hand-written: `docs/porting.md`, *G7: the repository rulings*) |
| `graph.py`, `recallfile.py` | `touch/graph.ts` (the touch graph: the strong and weak halves, their prints, the cache file), `touch/recallfile.ts` (`memory_recall({file})`'s sentences, history line and linked names; #316 G7) | 1 — Core, as the hand-written `touch/` modules they replaced | `bantamkit/touch/graph.py` (`TouchGraph`), `bantamkit/touch/recallfile.py` (`linked_names` keeps the hand-written refusals: `docs/porting.md`, *G7: the touch graph rulings*); `touch/index.ts` stays the hand-written `touch/__init__.py` |
| `hooknative.py` | `hooknative.ts`: `realDir`, the host's native memory directory (`resolveNativeMemory`, `nativeMemoryDir`) and A's export into it, split out of `hookadapter.ts` so the capability tiers do not import the hook dispatcher (#316 G7, J95-6) | 1 — Core, as `storage/tiers`, which imports it (the hook adapter `hookadapter.py` imports it too) | `bantamkit/hooknative.py` (`NativeMemory`, `NativeExport`; the hand-written resolver, `_real_dir` fallback and fact text it kept until J95-F are gone, owner rulings S1-S5 of 2026-12-05: `docs/porting.md`, *G7: the owner rulings of 2026-12-05 landed*); `hookmessage.ts` is an adapter row |
| `hookadapter.py` | `hookadapter.ts`: the hook dispatch's synchronous core, every arm (#316 G7, J95-7B); its process steps (`hookio.ts`: stdout, the compaction and dream children, the update probe) are adapter rows, and its stdin shell is hand-written on each side (`hookshell.ts` on Node) | the layer of the hand-written module it replaced (`mcpserver.py`'s `--hook` runs it) | `bantamkit/hookadapter.py`: the hand-written stdin shell (`run_hook`: stdin read whole and decoded once, the SessionStart skills-line loader; owner ruling Q2) over the generated dispatch |
| `charsets.py`, `htmlentities.py` | `charsets.ts` (CPython 3.12.13's codec registry and single-byte tables, written by `runtime-ts/scripts/charsets-table.py`), `htmlentities.ts` (the HTML5 entity table; #316 G8, J96-2) | 1 — Core (data only) | none: `bantamkit/_codecs312.py` keeps its literal of the same registry (held equal by `--suite charsets`; cheaper to import), and the generated `docread` reaches neither table, because its charset decode and `unescape` are adapter rows to CPython's codecs and `html.unescape` (J96-4) |
| `repomap.py` | `repomap.ts`: the ranked definition map behind `repo_map` (the walk, the scan, the graph, the rank, the listing; #316 G8, J96-3) | 1 — Core (deterministic mechanics over files on disk; `mcpserver.py` and `evalrun.py` call it) | `bantamkit/repomap.py` (the dataclasses, the converters, and the Python answers the TypeScript does not give: the NUL and option checks; `docs/porting.md`, *G8 as it stands*) |
| `docread.py`, `docerror.py` | `docread.ts`: the document reader above its parsers (`sniff`, the xlsx / docx / html / mhtml / text rows and omissions, `extract`, `page`, every ceiling and refusal sentence), and `docerror.ts` (`DocumentReadError`, its own module so the seams can raise it without a cycle; #316 G8, J96-4). Its parsers are `docseams.ts`, not compiled: each is an adapter row whose Python half is the hand-written reader's own (`zipfile` / `zlib`, expat, `HTMLParser`, `email`, CPython's codecs) | 1 — Core (Layer 1 extraction; `mcpserver.py`, `evalrun.py` and `docmanifest.py` call it) | `bantamkit/docread.py` (the frozen dataclasses, the public names and ceilings, the parsers the seams reach, and the Python-only arms: `extract_pdf` over `pdfread.py` and `extract_textutil`; `docs/porting.md`, *G8 as it stands*) |
| `errors.py` | `errors.ts`: `BantamError`, the base of every bantamkit error (#316 J103-U4). Its `[[python_args]]` row keeps CPython's construction (`args`, `str()`, `repr()`, pickling) with JS's `message` / `name` for compiled code | 1 — Core (every module that raises a bantamkit error) | `bantamkit/client.py` re-exports it |
| `versioncmp.py`, `updatecheck.py` | `versioncmp.ts`: the dotted-version order (`compareVersions`, moved out of `npminstall.ts`, which re-exports it), and `updatecheck.ts`: the update line's reader and five-state decision (`loadRecord`, `decide`, `updateStatus`, `updateLine`; #316 G9, J97-2). Their primitives are `versionseams.ts` and `updateseams.ts`, not compiled: each is an adapter row whose Python half is the hand-written code (`_version_key` and its list order, `Path.read_text('utf-8-sig')`, `stdlib312.json_loads`, `str.strip`, `str.format`, the update command, the `pypi` key) | 1 — Core (the update line of `bantamkit_status` and the session header; `selfupdate.py` imports the comparator) | `bantamkit/updatecheck.py` (the public names, `UpdateStatus`, `record_path` and `_home`, `update_command`, and `_sync`: a caller's rebinding reaches the generated decision; `docs/porting.md`, *G9 as it stands*) |
| `hostinstall.py` | `hostinstall.ts`: the installer (`--install <host>`, `--install-hooks`, `--remove-hooks`): the hosts, the merge and its refusals, the hook plan, ownership, the consent gate and every report line (#316 G9, J97-4). Its per-runtime pieces are `hostinstallseams.ts`, not compiled: each is an adapter row whose Python half is the hand-written code (the paths, `_read_config`, `_write_config` and its indent and escapes, the backup, the `claude` spawn, `this_command`, `hook_command`, the conflict texts, truthiness); `installSelf` and the kept install stay Node-only | 5 — Composition (`mcpserver.py`'s install flags; the hook tier of `storage/tiers` asks `has_bantamkit_hooks`) | `bantamkit/hostinstall.py` (every public and private name, the three refusal classes, the hand-written halves the seams read, and `_resync`: a caller's rebinding reaches the generated installer; `docs/porting.md`, *G9 as it stands*) |
| `selfupdatecore.py` | `selfupdatecore.ts`: the `--update` decision once the index body is in hand (`updateDecide`: parse, record, compare, route, the installer through a seam, the read-back, the report), `latestFromIndexPayload` and every sentence (#316 G9, J97-5). Its per-runtime pieces are `selfupdateseams.ts`, not compiled: each is an adapter row whose Python half is the hand-written code (the refusal class, `str.format`, the routes, `stdlib312.json_loads` and pip's version path, `record_update`, `shlex.join`, `str.strip`); the async shell `selfupdate.ts` (the fetch, the installer spawn, the read-back, the command builders) is not compiled | 5 — Composition (`mcpserver.py`'s `--update`) | `bantamkit/selfupdate.py` (every public name, `UpdateRefused`, `Origin`, `ROUTES`, `fetch_index`, `run_installer`, `installed_version`, `upgrade_command`, and `_resync`: a caller's rebinding reaches the generated decision; `docs/porting.md`, *G9 as it stands*) |
| `mcpreport.py` | `mcpreport.ts`: the MCP report analyst over the host's log and the event log (`parseHostLine`, `pairCalls`, the scans, the mutually-unique `join`, `render`, `buildReport`, `resolveEventLogPath`; #316 G9, J97-3). Its primitives are `mcpreportseams.ts`, not compiled: each is an adapter row whose Python half is the hand-written code (`Path.read_text(errors="replace")`, `stdlib312.json_loads`, `parse_timestamp`, the call and error patterns, `sorted`, the lower median and the durations line, the tuple bucket key, the f-string of a number, `sys.platform`) | 5 — Composition (`mcpserver.py`'s `--mcp-report` and the status line call it) | `bantamkit/mcpreport.py` (the six dataclasses, the public names and the patterns, `Path` in and out, and `_sync`: a caller's rebinding reaches the generated report; `docs/porting.md`, *G9 as it stands*) |
| none: reached through an adapter row | `oserror.ts` (`isOsError`), `skillreportdeps.ts` (the `skillreportDeps` test seam), both Node-only modules (#316 G6) | as the row above | — |
| `_ts2py_runtime.py`, `_ts2py_adapters.py` | `tools/ts2py/python/ts2py/runtime.py`, `tools/ts2py-bantamkit/adapters.py` | support, no layer | — |

A generated module stays in the layer its TypeScript source is in; generation moves no
boundary. Two seams keep it there:

- **The shim.** Every generated module is reached through a hand-written module under the old
  name, which keeps the public Python API (snake_case names, dataclasses, `Path` arguments,
  Python exceptions) and converts values at the crossing. A caller imports the shim, never
  `_generated/`.
- **The adapters.** An import the compiler does not compile (a hand-written Python module, a
  Node builtin such as `node:fs`) resolves only through a row in `tools/ts2py-bantamkit/ts2py.toml`,
  written in `tools/ts2py-bantamkit/adapters.py`; each row names why the Python is the same function
  and the measurement that pins it. An import with no compiled module and no row is a compile
  error. JS semantics the subset needs (`===`, UTF-16 strings, `sort`) are in
  `_ts2py_runtime.py`.

**The compiled build.** The same 57 modules and `_ts2py_runtime.py` are also compiled with mypyc
into the platform wheels on PyPI (`BANTAMKIT_MYPYC=1` in `runtime-py/hatch_build.py`,
`tools/release/build-wheels.sh`); `_ts2py_adapters.py` stays interpreted. Compiling moves no
layer and changes no answer: the conformance suites run against both builds
([Install → Compiled wheels and the pure fallback](install.md#compiled-wheels-and-the-pure-fallback)).

To change one of these modules, edit the TypeScript and regenerate
([Install → Working on a generated module](install.md#working-on-a-generated-module));
`docs/porting.md` (*Generated modules*) has the full history and every ruling.

## How the layers interact

Core imports wording from `contract` and numbers from `profile` — never
the reverse (`test_layers.py::test_import_direction` fails the suite if
`contract.py` or `profile.py` ever imports core). Constructor arguments
always win over profile defaults; `None` means "resolve from the default
profile". The default profile ships today's values, which are
4b-calibrated — that calibration is now *named data with a comment saying
so* instead of silent constants.

Two rules got sharper in the 2026-08-11 RB-P round, without any boundary
moving:

- **Core may not assume a property of the deployment; Composition affirms
  it.** `CritiqueGate`'s verdict memo needs sampling to be *deterministic*,
  and one adapter (`OpenAICompatible`) covers Ollama, llama.cpp, vLLM and
  OpenRouter — where a pinned seed is best-effort. Layer 1 can check the
  seed mechanically and does; it cannot check the backend, so it refuses to
  guess. `CritiqueGate(deterministic_sampling=...)` defaults **off**, and
  the eval harness — Layer 5, which chose the endpoint — affirms it for
  itself. A library correctness argument that rests on a deployment choice
  the library does not make belongs at the layer that made the choice.
- **A critic paired with a task whose source was withheld is a recipe
  defect, not a gate defect.** RB-P8's guard lives in Layer 5 for that
  reason. Degrading `GroundedCritiqueGate` to pass through on empty
  evidence would have been a Layer-1 change that made every consumer's
  grounded gate defeatable by calling no tools — the opposite of what it is
  attached to do. When the mechanism is behaving correctly and the
  composition is wrong, the composition is what changes.

## What this buys

- **Contract iteration without core risk.** The P2/P4 fixes (tiered
  verdict contract, constrained decoding, answer-repair) edit
  `assets/contracts/` and `contract.py` only; the mechanics that measured
  correct on four models stay untouched.
- **The TS port shrinks.** Layers 2 + 4 are pure asset-pack data, shared
  verbatim across runtimes. A port implements Layers 1 + 3 and whatever
  Layer-5 surface it wants; the words and numbers come from the same
  files this runtime reads.
- **Recalibration becomes explicit.** Changing a budget means editing a
  named profile in a reviewable diff — and `test_layers.py` fails if the
  *default* profile drifts from its documented values without the guard
  being updated deliberately.

## Known debt

- **"Layer 1 imports no `mcp` and touches no filesystem" is a sentence, not an
  assertion.** `test_layers.py::test_core_purity` scans a core module for leaked
  *contract literals*; `test_import_direction` runs over `contract.py` and
  `profile.py` only. Neither one reads a core module's import list, and there is
  no Node counterpart to either — `runtime-ts` has no layer test at all. So the
  purity of `workplan.ts` is true today by inspection (it imports nothing; the
  generated `workplan.py` imports only `_ts2py_runtime` and its shim adds
  `typing.Any`) and would stay green if someone added `import json, pathlib`
  tomorrow. Repo-wide and pre-existing: it
  is the property every Layer 1 row here claims.
- Tool-observation wording is still inline in `filegraph.py` (repeat
  annotations) and `memory/component.ts` (save feedback; runtime-py runs it
  compiled, as `_generated/component.py`). It is
  model-facing, but it measured fine cross-model, so it moves in a later
  contract cycle, not this one.
- The agent↔component protocol is duck-typed and undeclared, so it can
  widen silently. `Memory.setup` now hard-requires `Agent.add_batch_scope`
  (`2dbe162`); nothing states that requirement except the `AttributeError`
  a non-conforming agent would raise. A declared protocol for what a
  component may expect of its agent is Layer-1 work waiting for a second
  component to need it.
- Only the `default` contract and profile exist. Per-model/per-tier
  variants are the P6 work that lands on top of this seam. (P2's tier —
  constrained decoding via `response_format` with a 400-fallback memo —
  shipped in v0.9.0; the tool-argument boundary is covered generically
  by `Agent`'s schema coercion from the same cycle.)
