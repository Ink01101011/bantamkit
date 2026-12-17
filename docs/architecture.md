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
| **1 — Core** | deterministic mechanics, proven cross-model: agent loop, gate control flow, memory store, filegraph ledger/cache, token accounting, dependency-graph batching | `agent.py`, `memory/`, `filegraph.py`, gate mechanics in `critique.py` / `structured.py`, `textutil.py`, `workplan.py` / `workplan.ts` (the Kahn batcher: pure computation over the nodes it is handed — `workplan.py`'s only import is `typing.Any` and `workplan.ts` imports nothing, read off the two files rather than asserted by a gate; see the note below) |
| **2 — Contract** | everything the model reads or writes: instruction/feedback/evidence wording (data) + outbound parsing (code) | `contract.py` + `assets/contracts/`; rubrics, skills, tool schemas in `assets/` |
| **3 — Transport** | wire protocol, retries, timeouts, (future) server capability detection | `client.py` |
| **4 — Policy/Profile** | tunables as named data: turn budgets, retry caps, evidence budgets | `profile.py` + `assets/profiles/` |
| **5 — Composition** | user-owned recipes: `Agent.use(...)`, eval configs (`lean`/`full` are named compositions), the MCP server | `mcpserver.py`, `eventlog.py` (the MCP event log — a deployment diagnostic, off unless an operator asks for it: [eventlog.md](eventlog.md)), `mcpreport.py` (the read-only analyst over that log and the host's: [mcpreport.md](mcpreport.md)), `shiftwork.py` (the shift-work adapter surface — its logic imports no `mcp`, only `mcpserver.py` does), `examples/`, eval config wiring |

**Measurement** is not a product layer — it is the boundary keeper:
`evalrun.py` produces the evidence, the claims-transfer table in the eval
docs is the regression test that contract hasn't leaked into core, and
`tests/test_layers.py` enforces the boundary mechanically (golden
byte-identity for every contract string, core-purity scan, import
direction, profile-value guard). New primitives must measure uplift on
more than one model before promotion.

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
  purity of `workplan.py` / `workplan.ts` is true today by inspection (their
  imports are `typing.Any` and nothing, respectively) and would stay green if
  someone added `import json, pathlib` tomorrow. Repo-wide and pre-existing: it
  is the property every Layer 1 row here claims.
- Tool-observation wording is still inline in `filegraph.py` (repeat
  annotations) and `memory/component.py` (save feedback). It is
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


## Experimental ADLC: Shiftwork ownership boundary (A2)

**Status: proposed for review, 2026-12-17.** This is a source audit and
architecture decision for [A2 (#373)](https://github.com/Ink01101011/bantamkit/issues/373),
not a change to the shipped Shiftwork contract or to the 1.0.0 release.
The authoritative ecosystem decision and live issue graph are
[ex-workflow A1 (#59)](https://github.com/Ink01101011/ex-workflow/issues/59)
and [its merged ADR §31](https://github.com/Ink01101011/ex-workflow/pull/74).
Only the integrated composition changes ownership; standalone Bantamkit
retains every existing behavior.

### Baseline, method and evidence

Audited Bantamkit release/1.0.0 at
[`7a760ea689482f8617cdd3a682abbf2ce8a418be`](https://github.com/Ink01101011/bantamkit/tree/7a760ea689482f8617cdd3a682abbf2ce8a418be)
(not a release artifact), against ex-workflow 1.4.2 at
[`7b26d0bc5f3cea94aecf6f184f2aaadab7eeb7c8`](https://github.com/Ink01101011/ex-workflow/tree/7b26d0bc5f3cea94aecf6f184f2aaadab7eeb7c8)
(the merged A1 is documentation only). This document is based on Bantamkit
main `d7b5605942fd7f6d3dc2314796120ce32221c8e4`; the audit describes the pinned release branch,
not an assertion those functions have landed on main. No release branch is
changed. The 1.0.0 npm/PyPI artifacts and conformance gate remain #312/#316/#318.

Read `docs/shiftwork.md`, `docs/architecture.md`, `assets/schemas/shiftwork-checkpoint.json`,
`runtime-ts/src/{shiftwork,shiftworkcore,workplan,jobbudget,experiment,tokenledger}.ts`,
`runtime-ts/src/storage/lock.ts`, the Python Shiftwork shim and existing tests,
and `tools/shiftwork/driver.py`. Checkpoint keys are exactly
`version, job, plan, state, history, retro, handoff`. The v1 checkpoint is
an authoritative **legacy** lifecycle: not just session metadata. The TS
pure core contains business judgments, even though the file I/O is split
out; moving the whole module into a shared SDK would therefore duplicate
the integrated workflow engine. The five Shiftwork tools are draft, plan,
clock-in, clock-out and status. The public MCP contract remains unchanged.
The root SDK barrel is not yet a stable integrated execution contract.

### Ownership matrix

Key: **E** = ex-workflow authoritative decision in integrated mode;
**B** = Bantamkit infrastructure/factual observation, never a second workflow
decision; **L** = existing Shiftwork behavior stays standalone-only;
**F** = future compatibility/read-only facade under C4. Test paths in the
Bantamkit column are under `runtime-ts/test/`; ex-workflow paths are relative
to that repo. They are inspected regression cases, not assertions that the
entire suite was freshly executed.

| Operation / current Shiftwork implementation | Integrated owner and existing ex-workflow API | Regression evidence / disposition |
|---|---|---|
| Draft/ticket validation, initial cursor, brief files: `draftPlan`, `draftWriteLocked`; schema job goal, constraints, unit fields | **E** `init`, `addItem`, `applyAction`, methodology config; **B** generic checked file writes. No integrated `draft` mutating a legacy checkpoint. | `shiftwork-draft.test.mjs` dry run, invalid keys and second write refused; `src/core/methodology.test.ts`, `src/adapters/file.test.ts`. **L/F** legacy draft or explicit import preview only. |
| Dependency validation, priorities, batches, ready/cursor, terminal/dropped semantics: `workplan.plan`, `batchView`, `readyIds`, `clockIn`, `clockOutLocked` | **E** `plan`, `next`, `toExNodes` (ex-flow), WIP/role/resource/fairness/deadline policies. **B** path collision observation and resource reservation as host facts; never batch integrated items. | `workplan.test.mjs` duplicate/unknown/cycle and stable order; `shiftwork.test.mjs` D1/D2/D3 (#164, graph advance, dropped satisfies dependency); `src/core/planner.test.ts` dependency must be done, limits. **L** DAG scheduler; **F** status projection only. |
| File ownership/touches, in-flight contention, workspace and candidate worktree isolation: `touchesOf`, `contention`, `workplan.plan`, `candidateGate` | **B** enforce actual lease/workspace/write permissions/overlap per authorized attempt, return contention or denial; **E** schedule/replan/block via `next`/policy, Experimentation admission. A path declaration is not a sandbox. | `workplan.test.mjs`; `experimentation.test.mjs` shared touches, concurrency cap; `src/core/planner.test.ts`, `src/methodologies/experimentation/index.test.ts`. C1 must prove actual isolation. |
| Brief synthesis, invariants, do_not, upstream, prior attempts, handoff/files: `clockIn`, `upstreamOf`, `attemptsOf`, `hints` | **E** `synthesizeBrief`, `next`, policy versions, selected role; **B** fetch authorized context, observed artifacts and non-authoritative session metadata. **L** checkpoint prompt template. | `shiftwork.test.mjs` brief synthesized, D1 wave, #324 hints; `src/core/brief.test.ts`, `src/core/complete.test.ts`. Do not regenerate a conflicting brief. |
| Dispatch and launch/relaunch log: `recordBrief`, `briefed`, `clockIn`, driver; best-effort brief append, no cursor mutation | **E** durable dispatch acceptance and recovery decision; **B** session launch/cancel/lookup + durable attempt receipt. **L** legacy clock-in; **F** resolve approved dispatch identity, not select a unit. | `shiftwork.test.mjs` two briefs/relaunch, no ledger write still returns brief, unbriefed cursor clock-out; `src/core/brief.test.ts`, `src/core/planner.test.ts`. A host receipt is not proof engine accepted a dispatch. |
| Role/model declaration and agent ID: `modelRefusal`, `accountingRefusal`, `reservedRefusal`, `AGENT_ID` | **E** role and capability policy (`assignRole`, `requireCap`, `checkGate`); **B** authenticate/bind actual executor, model/provider and identity, reject spoofed host properties. | `shiftwork.test.mjs` wrong/absent model fails before write, reserved fields and #117; `src/core/planner.test.ts`, `src/core/gates.test.ts`, `src/core/authors.test.ts`. Legacy model allowance is not actor authentication. |
| Questions, relay probe, irreversible/prove/authorized: `pendingQuestions`, `probeRefusal`, `probePasses`, `irreversibleGate`, `relayRefusal` (#225) | **E** `openQuestions`, `raisePending`, `decide`, risk/escalation policies and gates. **B** execute allowlisted, bounded probes and enforce permission before actual irreversible tool action; return exit status/revision/evidence. | `shiftwork.test.mjs` open question precedence; `tools/conformance/suites/shiftwork.mjs` relay/authorization legacy cases; `src/core/complete.test.ts` question unblocks parent, `src/core/gates.test.ts` pending decisions, `test/risk-gate.e2e.test.ts`. Raw shell probe + checkpoint verb allowlist are not integrated authorization. |
| Completion status, attempts ring, history, handoff, cursor: `clockOutLocked` validates then mutates and writes; success when done/dropped | **E** `complete`, `applyAction`, evidence/gate/pending/blocked/rework/live event history. **B** execution outcome and artifact receipt. **L** status changes and cursor update. | `shiftwork.test.mjs` schema refusal no write, 5 history entries, D2, D3; `src/core/complete.test.ts` gate failure immutable, rework, follow-ups, escalation. Cannot translate `done` into approval automatically. |
| Review independence/grouped review, dropped-member refusal, repair/resume hints: `reviewsRefusal`, `droppedReview`, `repairHint`, `reviewHint` (#263/#307/#310/#324) | **E** `authorsOf` (internal), `checkGate`, `decide`, `independenceConflicts`; select grouped review/profile via engine; **B** actual principal/worker/thread linkage and changed paths/revisions, no approval in hints. | `shiftwork.test.mjs` #324 changed member, resume cap, uncommitted reviewer; `src/core/authors.test.ts`, `src/core/gates.test.ts` multi-stage authors, rework evidence freshness. Hints are data, not authorization. |
| Investigation and experimentation: `investigationRefusal`, `runOutputRefusal`, `conclusionRefusal`, `experimentationRefusal`, `freeze`, `frozen`, `submitRefusal`, `rank`, `candidateGate` (#264/#265) | **E** existing Investigation/Experimentation factories, ceremonies, independence/frozen-input checks, `compareRuns` and promotion; **B** isolate worktree, measure real harness result, exact SHA, actor, resource and provenance. **L** legacy ranking/conclusion and frozen ledger gates. | `investigation.test.mjs` run-output, independent replay and resolved refusal; `experimentation.test.mjs` frozen base, candidate cap, submit/validate refusals, ranking; `src/methodologies/{investigation,experimentation}/index.test.ts`, `src/common/compare-runs.test.ts`. |
| Follow-ups and agreements: `followUpsRefusal`, `followUpUnit`, `followUpsGraphRefusal`, `agreementsChange` (#260/#261) | **E** `addItem`, `complete` follow_ups/lessons, `applyAgreement`, `retireAgreement`, versioned promotion; **B** verify referenced artifact exists; capture proposed memory/skill changes only. | `shiftwork.test.mjs`, `tools/conformance/suites/shiftwork.mjs`; `src/core/complete.test.ts` parent/tag and lessons, `src/core/agreements.test.ts` replace/retire. No host-created workflow item or policy. |
| Budget admission and corrections: `budgetView`, `jobbudget.budget/refusal`, `candidateGate`, zeroTokensRefusal; tokens/units/wallclock_ms | **E** `plan`, `remaining`, `estimateTokens`, `complete`, `correctAccounting` with tokens/turns/wallclockMs, per-iteration reservation and corrections. **B** raw observed usage (incl. failed attempts) and operational hard limits. **L** per-unit/median legacy admission and uncommitted cancellation. | `jobbudget.test.mjs` median, in-flight, uncommitted, nulls; `src/core/{planner,budget,accounting,complete}.test.ts`. Dimensions are not equivalent: a unit may take many turns; a total token number is not necessarily input/output/cache classes. |
| Transcript/token ledger, session/agent linkage: `tokenledger.read`, `clockOutLines`, reserved ledger fields | **B** read observed provider/request usage, deduplicate stable source/request IDs, preserve omissions/unknowns and provenance; **E** dedupe accepted receipt, book actual usage once per attempt and apply corrections. | `tokenledger.test.mjs` split records one request, cross-file dedupe, malformed missing usage not zero, subagent parent attribution; `src/core/accounting.test.ts`. Current Shiftwork accepts null accounting and supplied counters; not trusted evidence by itself. |
| Validation and serialization: `readValid`, strict schema/asset, PyValue, round-trip, `status` and `planBatches` | **E** owns canonical TS workflow schema/event semantics; **B** generic codec/storage validation injected by E, diagnostic/projection reads. **L** v1 checkpoint schema & exact refusal dialect; **F** read-only translation labelled provenance. | `shiftwork.test.mjs` decoder/schema/UTF8/unknown keys, exact numeric representation; `src/adapters/file.test.ts`, `test/api-surface.test.ts`, `test/compat.test.ts`. Do not maintain a second integrated schema in assets. |
| Persistence, locks, recovery: `acquireLock`, `stealIfStale`, `stillHeld`, `releaseLock`, `sweepLeftovers`, `clockOutLocked` log-then-fsync/temp/rename and best-effort uncommitted marker (#116/#137/#162/#351); separate `storage/lock.ts` | **B** generic durable write/CAS/lease/fencing/receipt store, only after measured contract. **E** authoritative state version, reconciliation and accept/reject/retry. **L** legacy lock path/checkpoint protocol. Do not infer cross-host fencing or use two locks over one state. | `shiftwork.test.mjs` stale lock, concurrent different units, symlink, failed commit retry and marker; `tools/conformance/suites/shiftwork.mjs` J101-1 mixed-runtime concurrency; `src/adapters/file.test.ts` lock, atomic save, ownership changes, no partial writes. Existing lock implementations have different contracts and need B1/C3 review, not blind reuse. |

### Proposed host SDK seam (B1/B2, not implemented)

Place the integration composition in ex-workflow's outer adapter; the pure
kernel remains host-neutral. Bantamkit exposes a generic structural port,
with no runtime import or type import from ex-workflow. Caller injects
versioned canonical validators/codec, credentials and scoped policy grants.
Names below describe capabilities, not promised API exports.

| Port capability | Input / factual result | Boundary |
|---|---|---|
| Workspace and execution | opaque authorized attempt, repository revision, workspace scope, allowed operation/tool and limits → isolated handle, accepted/running/terminal/unknown result, stdout/stderr artifact handles, exit status; cancel/inspect/cleanup | Reject mismatched token/scope, no automatic retry of ambiguous side effects; actual isolation and principal binding under C1. |
| Artifact/probe observation | workspace handle + scoped relative paths, declared probe and revision → digest/immutable ref, path, revision, actor, command outcome | No accepting gate or calling arbitrary shell solely from a checkpoint/prompt; provenance and freshness inputs, not policy verdict. |
| Usage | provider request IDs + session/attempt context → measured split usage, duration, model, observation source, missing/estimate flags | Preserve real spend even on failed attempts; no workflow admission logic or auto corrections. C2 links receipt identities. |
| Receipt and storage | opaque key, version, value and expected version → immutable receipt or versioned CAS/refusal; lock/lease with fencing and explicit scope | Host store must document atomicity/durability, duplicate and conflicting writes, stale-holder behavior; engine state is singular. |
| Context, memory, skills | authorized context lookup, versioned skill material, candidate correction/proposal → bounded data with provenance | Cannot mutate active profile, approval, dispatch or budgets. |

Integrated workflow types (Brief/Handoff/Evidence/Accounting, dispatch IDs,
attempt IDs, state and schema version) belong to ex-workflow B2; transport
fields above are provisional. No new exported signature, dependency,
package or optional install is approved by this audit. B1 may reuse existing
generic functions only if their behavior meets the above boundary and the
dual-runtime conformance contract; it must not import `shiftworkcore` as
an integrated lifecycle engine. Host safety limits can refuse execution but
cannot make a policy accept or advance a task.

### Legacy migration, reconciliation and rollback (C4)

- Preserve the v1 JSON file, brief files, history/retro, artifacts, role
  configuration and append-only log with checksums and origin identifiers.
  Freeze mutations; detect in-flight units, stale leases/markers,
  unresolved questions, uncommitted/corrupt logs and external side effects.
  Migration must be explicit, dry-run first; a job that cannot be reconciled
  remains legacy-only. Keep an immutable source backup and an import report.
- Map goals/descriptions, unit IDs/dependencies and artifact references as
  input proposals. Do **not** treat dropped as done, role as actor identity,
  `done` as approval, history ring as complete log or cursor as dispatch.
  Missing/ambiguous history is unknown, not fabricated. Historical evidence
  carries legacy provenance and must be independently reverified if relied
  on. Preserve bounded attempts, handoff/questions and agreements as data
  or proposals, not trusted active policy. Keep original accounting/unit
  numbers separate unless an attributable provider observation is available;
  never invent token splits, turns or timestamps.
- On operator approval create one new ex-workflow run with a source
  snapshot ID and idempotent import mapping; select method/profile and
  initial disposition deliberately. No two active owners for the same job.
  A compatibility facade may display progress or forward an authorized
  engine dispatch; it cannot mutate the old cursor/checkpoint or implement
  a parallel gate. Existing standalone users keep legacy API and behavior.
- Distinguish three durable identities: engine dispatch, actual host
  execution attempt, immutable receipt. Persist planned dispatch before
  launch; if crash after launch, inspect host by idempotency key rather than
  assume execution never happened. Log an observation independently of state
  acceptance; after log-before-state crash, retry acceptance once with the
  original receipt and state-version check. After state-before-response
  crash, read accepted receipt and return same result. A real new execution
  is a new attempt and cost, even if previous state commit failed. Unknown
  external effects block for operator reconciliation.
- Legacy log appends before checkpoint rename; `uncommitted` cancels the
  newest clock-out for its unit and is best effort. Crash before marker,
  after rename but before response, or split lock/fence windows can leave
  ambiguous state. The legacy accounting view may omit cost of a real
  execution whose state commit failed; integrated receipts must retain that
  cost. The pinned lock comments acknowledge a cross-host stale-holder
  overwrite window; scope first implementation to demonstrated storage
  guarantees and disallow unproved shared multi-host writes. A generic
  `storage/lock.ts` lease is not proof of CAS/atomic commit.
- Rollback before any integrated execution: restore original ownership only
  after disabling new dispatch and checking no host attempt remains. After
  any real execution: quiesce, reconcile external effects, preserve both
  audit trails and explicitly reconcile state; do not restore a stale
  checkpoint and silently rerun work. Deprecation only after C4 tests prove
  migration/rollback and F1 verifies npm/Python parity, owner approves public
  changes and compatibility window. No automatic migration or release here.

### Read-only probes and limitations

Executed 2026-12-17 with Node v26.13.0. Pinned release blob for
`workplan.ts` = `1313e93c416e4e9edc3b6b9f0c955b08bbc8c16a`;
`jobbudget.ts` = `7e51375514c713846405347c22a2aec0835c2257`.
Both local source blobs were verified identical to the audited release
revision before importing directly with Node's TypeScript stripping.
ex-workflow tested against the locally built 1.4.2 dist from A1's unchanged
runtime source. Assertions passed (exit 0):

| Probe | Result |
|---|---|
| A dropped, B depends on A: ex-workflow plan / Shiftwork projection (batchView strips dropped dependency, then workplan) | ex-workflow dispatched `[]`; Shiftwork projection batches `[["B"]]`. With A done, ex-workflow dispatched `["B"]`. Do not equate terminal semantics. |
| Two independent nodes touching src/a.ts | Workplan batches `[["A"],["B"]]`, held B by A on src/a.ts. This is declaration scheduling, not filesystem enforcement. |
| A↔B cycle | Workplan refused `the graph has a cycle: A -> B -> A`. |
| Accounting A=500 tokens/10ms, uncommitted marker, new A=700 tokens/20ms | Legacy budget spent tokens=700, units=1, wallclock_ms=20. With limit 2000 tokens/3 units: remaining 1300/2. Not evidence that the first execution cost zero. |

Reproduce: import the pinned `workplan.ts` and `jobbudget.ts` using
`node --input-type=module` (Node 26); call `plan([{id:"B",depends_on:[]}])`,
`plan([{id:"A",depends_on:[],touches:["src/a.ts"]},{id:"B",depends_on:[],touches:["src/a.ts"]}])`,
and `plan([{id:"A",depends_on:["B"]},{id:"B",depends_on:["A"]}])`.
For the budget, pass `[{event:"brief",unit:"A"},{unit:"A",tokens:500,duration_ms:10},{event:"uncommitted",unit:"A"},{event:"brief",unit:"A"},{unit:"A",tokens:700,duration_ms:20}]`
with limits above and in-flight 0. In ex-workflow create a state with A
and B depending on A, move A to dropped/done respectively and call
`plan` with candidates filtering todo and throughput concurrency 10.
The local checkout of Bantamkit differs in three inspected blobs
(`shiftwork.ts`, `experiment.ts`, `shiftwork.test.mjs`); the exact
release commit is not available in local Git, so no entire Shiftwork suite
or two-runtime conformance execution is claimed. Source and existing test
cases were fetched at the actual pinned revision. This is a documentation
audit; code/schema/public surface unchanged. B1/C1/C2/C3/C4/F1 must run
real adapter, crash and conformance cases against exact artifacts.

**Handoff / decision requested:** accept one authority in ex-workflow,
keep independent Shiftwork legacy, and use injected generic Bantamkit ports.
B1 (#374) and B2 (ex-workflow #60) refine the boundary and contracts after
A2 review; B4 (#375) waits on B3 compiler proof; C4 (#378) proves explicit
migration and rollback. All integrated implementation remains gated on
verified stable 1.0.0 npm/PyPI artifacts, parity, and other issue blockers.
No behavior removal, release milestone change or publication is part of A2.
