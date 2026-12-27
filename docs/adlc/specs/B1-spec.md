# B1 spec: host-neutral Bantamkit infrastructure SDK

Issue: [ADLC B1 (#374)](https://github.com/Ink01101011/bantamkit/issues/374). Design:
[`../adr/B1-host-neutral-ports.md`](../adr/B1-host-neutral-ports.md). Tasks: [`../plans/B1-plan.md`](../plans/B1-plan.md).
Inputs:
- the A2 audit ([#373](https://github.com/Ink01101011/bantamkit/issues/373)), merged as `docs/architecture.md` on main
  (PR #383);
- the charter [ex-workflow #59](https://github.com/Ink01101011/ex-workflow/issues/59).

**Gate (G0).** No requirement below is implemented until
[#318](https://github.com/Ink01101011/bantamkit/issues/318) closes with stable npm and PyPI 1.0.0 and its parity
artifacts. The work starts from that release's tag.

Every requirement has an ID, a statement and a proof. A proof is a test or check that fails when the requirement is
broken. Test paths are relative to the repository root. "Both runtimes" means the TS runtime (`runtime-ts`) and the
generated Python runtime (`runtime-py`, ignored Crabpot output). Edit business logic under `runtime-ts/`; native packaging/shims under `tools/python-package/` and tracked Python verification under `tests/python/`. Build the Python package before executing its tests.

## R1: Public ports only, no cycle, no ex-workflow dependency

| ID | Requirement | Proof |
|---|---|---|
| R1.1 | `bantamkit-mcp/ports` (subpath `"./ports"` in `runtime-ts/package.json` `exports`) is the only new public entry. The root `"."` export list is unchanged from the 1.0.0 tag. | `runtime-ts/test/ports-api.test.mjs`: it imports `"."` and compares its sorted export names with `docs/adlc/root-api-1.0.0.json`, which is captured from the 1.0.0 tag. It must be equal. |
| R1.2 | The export names and kinds of `bantamkit-mcp/ports` match the checked-in snapshot `docs/adlc/ports-api.json`, and any difference comes with a `PORTS_VERSION` bump of the right class (ADR §7). | `ports-api.test.mjs` takes the snapshot diff and runs a bump-class check. A fixture consumer under `runtime-ts/test/fixtures/ports-consumer/` compiles with `tsc --noEmit`. It imports only `bantamkit-mcp/ports` (with `paths` resolution to the built package), and any deep import (`bantamkit-mcp/dist/...`) must fail to resolve under `exports`. |
| R1.3 | Modules under `runtime-ts/src/ports/`, except `ports/adapters/`, import only other `ports/` interface or value modules and `errors.ts`. They import no `node:*`, no `@modelcontextprotocol/sdk`, no `shiftwork*.ts`, no `mcp/*` and no `cli.ts`. | `runtime-ts/test/ports-imports.test.mjs` is a static import-graph walk over `src/ports/**` with an allowlist. It fails on any import outside the allowlist. |
| R1.4 | The `ports/` import graph has no cycle, and no module outside `ports/` imports from `ports/` except `ports/adapters/` consumers that the snapshot lists. | The same test runs Tarjan's algorithm on the graph and asserts every SCC has size 1. It also asserts the reverse-edge allowlist. |
| R1.5 | B1 ports do not import `ex-workflow` or `@ex-workflow/*`, directly or transitively via a workflow lifecycle module. No new workflow dependency is added. The existing v1.0.0 legacy dependency remains unchanged. | `ports-imports.test.mjs` traverses the pure ports import graph and compares the manifest dependency set to the v1.0.0 baseline. Zero new workflow dependencies or lifecycle imports in the ports graph. |

## R2: Port contract (shape and semantics)

| ID | Requirement | Proof |
|---|---|---|
| R2.1 | The ports provide `ContextMemory`, `SkillCatalogue`, `Runner`, `ArtifactStore`, `LogSink`, `UsageMeter`, `OutputValidator`, `Clock` and `IdSource`, with the members in ADR §4. Every port in `Ports` is optional. | The API snapshot (R1.2) plus `runtime-ts/test/ports-shape.test.mjs`, which type-checks a `Ports` value with each port omitted in turn. |
| R2.2 | `Runner.invoke` resolves with an `InvocationResult` for every `Outcome`. It rejects only for a malformed `Invocation`, with `PortError('bad_request')`, before any execution. | `ports-runner.test.mjs` case "bad request rejects before execute": the fake's script records zero steps consumed. |
| R2.3 | Idempotency: a second `invoke` with the same `id` returns the same result (deep-equal) and executes nothing. | `ports-runner.test.mjs` case "idempotent replay": the step counter is unchanged. |
| R2.4 | Capability mismatch returns `failed` / `unsupported` without executing. | `ports-runner.test.mjs` case "unsupported capability". |
| R2.5 | Error codes are the closed set in ADR §5.6. A consumer helper `normalizeCode` maps any unknown code to `unknown`. | `ports-shape.test.mjs` enumerates the codes against the snapshot. A unit test covers `normalizeCode`. |
| R2.6 | Usage numbers that were not observed are absent, never `0`. `UsageObservation` is present on every result. | The R3.5 case, plus a `ports-usage.test.mjs` mapping test: `client.Usage` verdicts `MEASURED`/`UNREPORTED`/`UNCHECKED` map to `measured`/`missing`/`partial`, and `tokenledger` omissions go into `omissions`. |
| R2.7 | Ports carry no workflow decision. No port exposes plan, next, dispatch acceptance, budget admission, gate or approval members. | The snapshot review checklist in `docs/adlc/ports-api.json` header, plus a test that asserts no exported name matches `/plan\|next\|dispatch\|admit\|approve\|gate/i` except allowlisted value-type fields. |
| R2.8 | Deterministic clock and ids: with an injected `Clock` and `IdSource`, a fake run gives byte-identical results across runs and across both runtimes. | Conformance suite `ports` (R4.2): each fixture is run twice per runtime, and all four outputs must be equal. |

## R3: Mock-runner cases (the issue's acceptance criterion 2)

All cases use `FakeRunner` under a fake `Clock`. Each case asserts the outcome, the error code, the presence or
absence of `output`, the shape of `usage`, and **no state mutation**. That last check deep-freezes the `Invocation`,
the script and a sentinel "workflow state" object the caller holds. It then compares a `dumpJson` snapshot of each
before and after the call, and also checks that no file under a scratch `.shiftwork/` or checkpoint path changed
(mtime plus digest).

| ID | Case | Expected | Proof |
|---|---|---|---|
| R3.1 | success | `succeeded`; `output` is validated against `outputSchema`; usage is `measured` | `runtime-ts/test/ports-runner.test.mjs` "success" |
| R3.2 | invalid output | `invalid_output`; there is no `output`; `rawOutput` is kept; `error.details.errors` equals the `schemaRetryFeedback` text | "invalid output" |
| R3.3 | cancellation, both before the start and mid-run | `cancelled`. Before the start, zero steps are consumed and usage is `missing` with `turns: 0`. Mid-run, the usage observed so far is kept. The call resolves within the grace period. | "cancel before start", "cancel mid-run" |
| R3.4 | timeout, via `deadlineMs` and via `limits.timeoutMs` | `timed_out` / `timeout`; the smaller deadline wins; the call resolves within the grace period on the fake clock | "timeout deadline", "timeout limit" |
| R3.5 | missing usage | `succeeded`, but `usage.status` is `missing`, the token fields are absent (not `0`) and `omissions` is non-empty | "missing usage" |
| R3.6 | provider failure | `failed` / `provider`; `retryable` reflects the scripted fact; usage observed before the failure is kept | "provider failure" |
| R3.7 | unknown side effect | `unknown` / `unknown`; it is never coerced to `failed` | "unknown outcome" |
| R3.8 | no workflow state mutated, asserted in every case above | the before and after snapshots are equal; no `.shiftwork/` write happened | the shared helper `assertNoMutation`, called by every case |

## R4: Fixtures for TS and generated Python

| ID | Requirement | Proof |
|---|---|---|
| R4.1 | The pure parts of `ports/` compile through Crabpot with the existing `tools/crabpot-bantamkit/crabpot.toml`. That covers the value types, error codes, `FakeRunner`, `normalizeCode`, the default validator wiring and the fake clock. Every refusal is either fixed in TS or recorded on the charter as a prerequisite. There is no hand-written Python fallback. | `tools/Crabpot-bantamkit` census plus the generation check (the existing "generated bytes are committed" gate) passes with `_generated/ports/` present. |
| R4.2 | A new conformance suite `tools/conformance/suites/ports.mjs` runs every R3 case from shared fixtures in `tools/conformance/fixtures/ports/*.json` against both runtimes. | `node tools/conformance/run.mjs ports` exits 0, with the TS and Python outputs byte-equal after `dumpJson`. |
| R4.3 | Any runtime difference is a named, owner-approved divergence entry in the suite. Nothing is skipped silently. Cost alone is not a valid reason for a divergence. | The suite fails on an unlisted difference. The list is reviewed in the PR. |
| R4.4 | Python exposes `bantamkit.ports` (generated), importable without `bantamkit.mcpserver` or any network. | `tests/python/test_ports_import.py` imports it in a subprocess with `sys.modules` checked for `mcp`, `httpx` and `bantamkit.mcpserver`; none may be present. |

## R5: Compatibility (old API and legacy Shiftwork)

| ID | Requirement | Proof |
|---|---|---|
| R5.1 | The 1.0.0 root API is unchanged in TS (names and kinds) and in Python (`bantamkit.__all__` and the names listed in `__init__.py`). | `ports-api.test.mjs` (R1.1). `tests/python/test_api_compat.py` compares against `docs/adlc/root-api-1.0.0-py.json`. |
| R5.2 | Legacy Shiftwork behaves exactly as before: same MCP tool schemas, same checkpoint schema, same refusals. | The existing `runtime-ts/test/shiftwork*.test.mjs`, `tools/conformance/suites/shiftwork*.mjs` and `workplan`/`jobbudget` suites are green with no edits to their expected outputs. `git diff` of `assets/schemas/shiftwork-checkpoint.json` from the 1.0.0 tag is empty. |
| R5.3 | `shiftwork.ts`, `shiftworkcore.ts`, `workplan.ts` and `jobbudget.ts` do not import `ports/`, and `ports/` does not import them. | `ports-imports.test.mjs` (R1.3) plus its reverse check. |
| R5.4 | The npm and PyPI package smoke tests stay green, and the packed npm tarball contains `dist/ports/`. | The existing `packaging.test.mjs` and `install-shape.test.mjs`, extended with a `bantamkit-mcp/ports` import from the packed tarball. The PyPI smoke test imports `bantamkit.ports` from the built wheel. |
| R5.5 | The MCP server and both CLIs keep their surfaces. | The existing `cli-surface.test.mjs`, `server.test.mjs`, `tool-annotations.test.mjs` and `tools/mcpdrift` are green unchanged. |

## R6: Host adapter and missing capability

| ID | Requirement | Proof |
|---|---|---|
| R6.1 | `OpenAICompatibleRunner` implements `Runner` over the existing `client.ts`. It needs no new dependency, declares capabilities truthfully and honours `signal` by aborting the request. | `ports-openai-runner.test.mjs` against a local stub HTTP server: it covers success, 5xx leading to `failed`/`provider`, abort leading to `cancelled`, and a usage verdict mapping. No network beyond localhost. |
| R6.2 | The ADR records Claude Code / MCP host as a missing runner capability, and the gap is filed on the charter as a C1 prerequisite. | ADR §6, plus the charter comment link in the PR. |

## R7: Semver, docs and handoff

| ID | Requirement | Proof |
|---|---|---|
| R7.1 | `PORTS_VERSION` follows ADR §7, and the snapshot test enforces the bump class. | R1.2 |
| R7.2 | `docs/adlc/adr/B1-host-neutral-ports.md` is updated from "proposed" to "accepted" with the landed names, and the issue's handoff links the ADR, the pinned inputs (1.0.0 tag SHA, ex-workflow SHA) and the test logs. | PR checklist. Not closed until R1–R6 are green. |

## Traceability: issue → requirements

| Issue item | Requirements |
|---|---|
| Work 1: inventory, minimal stable exports, MCP/CLI as adapters, no host SDK in pure modules | ADR §2, R1.1–R1.4, R5.5 |
| Work 2: invocation/result, capability, cancel/timeout/error, structured output, deterministic ports, fake runner, one host adapter or a documented gap | R2.1–R2.8, R3.*, R6.* |
| Work 3: semver, parity, target I/O, DI, standalone and legacy Shiftwork preserved | R4.*, R5.*, R7.1 |
| AC 1: public ports only, no cycle, no ex-workflow dependency | R1.* |
| AC 2: mock runner cases, no state mutation | R3.* |
| AC 3: TS plus generated Python fixtures, npm/PyPI smoke, old API | R4.*, R5.1, R5.4 |
| Out of scope: no publish, no migration, no second authority, no hand-written Python | R2.7, R4.1, plan "Do not" |
