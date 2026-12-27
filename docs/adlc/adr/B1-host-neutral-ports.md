# ADR B1: host-neutral infrastructure ports

**Status: proposed, 2026-12-18. Docs only.** Issue: [ADLC B1 (#374)](https://github.com/Ink01101011/bantamkit/issues/374).
Charter: [ex-workflow A1 (#59)](https://github.com/Ink01101011/ex-workflow/issues/59). Boundary audit:
[A2 (#373)](https://github.com/Ink01101011/bantamkit/issues/373), merged as the "Experimental ADLC: Shiftwork
ownership boundary (A2)" section of `docs/architecture.md` on `main` (PR #383). Requirements:
[`../specs/B1-spec.md`](../specs/B1-spec.md). Tasks: [`../plans/B1-plan.md`](../plans/B1-plan.md).

**Gate.** No code under this ADR lands before [#318](https://github.com/Ink01101011/bantamkit/issues/318)
(stable npm and PyPI 1.0.0 with parity artifacts) closes. Every name below is a sketch for review. None of them is
a promised export until the gated tasks land and the owner approves the public change.

Historical inventory: `7a760ea6` (the A2 pinned revision, 0.40.1). Production baseline is now tag `v1.0.0`, merged to main by #402. Recapture the API inventory in T1 before implementation.

## 1. Context

A2 decided who owns what. ex-workflow is the single workflow authority (scheduling, dispatch acceptance, gates,
budgets, completion). Bantamkit supplies infrastructure and factual observation, and its Shiftwork v1 lifecycle stays
a standalone legacy path. B1 has to turn the A2 "Proposed host SDK seam" table into a small, versioned, host-neutral
TypeScript surface:

- ex-workflow (and any other host) can inject that surface without importing Bantamkit internals.
- B1 pure ports must not import ex-workflow or depend on its lifecycle. The released 1.0.0 already consumes ex-workflow for legacy compatibility; B1 must not expand that dependency or break its existing users.
- The Crabpot pipeline compiles the surface to Python, as it already does for the 1.0.0 core.

## 2. Inventory: what `runtime-ts/src/index.ts` exports today

At `7a760ea6` the root barrel (`"."` in `package.json` `exports`, the only subpath) re-exports **141 value names
and 28 type names** from 14 modules:

| Module | Values | Types | What it is | B1 disposition |
|---|---:|---:|---|---|
| `errors.js` | 1 | 0 | `BantamError` base class | **Keep**. It becomes the base of `PortError` (§5.6). |
| `contract.js` | 9 | 0 | contract document load/parse, `extractJson`, schema error messages | **Reuse** behind the structured-output validator (§5.5). It is not a port itself. |
| `pyjson.js` | 10 | 2 | JSON with Python-identical encode/decode (`dumpJson`, `parseJson`, `PyValue`) | Internal codec. Not a port. Stays exported for compatibility. |
| `pyjsonschema.js` | 8 | 2 | Draft-validated JSON Schema (`validate`, `iterErrors`, `bestMatch`) | **Reuse** as the default `OutputValidator` implementation. |
| `assets.js` | 6 | 1 | shipped asset lookup (`loadSchema`, `loadSkill`, `loadTool`) | **Wrap** behind `SkillCatalogue` (§4.2). |
| `memory/factfile.js` | 8 | 4 | fact file format | Internal. Stays exported. |
| `memory/pyyaml.js` | 6 | 3 | YAML subset emitter/constructor | Internal. Stays exported. |
| `memory/layers.js` | 6 | 1 | project/profile store discovery, grants | **Wrap** behind `ContextMemory` (§4.1). |
| `memory/component.js` | 4 | 5 | `Memory` façade: recall/save/compact/dream outcomes | **Wrap** behind `ContextMemory`. |
| `memory/dream.js` | 15 | 5 | consolidation internals | Internal. Stays exported. |
| `eventlog.js` | 9 | 1 | append-only JSONL `EventLog` with a size cap | **Wrap** behind `LogSink` (§4.4). |
| `memory/store.js` | 16 | 3 | `MemoryStore`, budgets, dedupe, scoring | Internal to `ContextMemory`. Stays exported. |
| `memory/pyfs.js` | 36 | 0 | Python-compatible filesystem helpers | Internal I/O. Not a port. Stays exported. |
| `shiftwork.js` | 7 | 1 | `clockIn`, `clockOut`, `status`: the legacy v1 lifecycle | **Legacy (L)**. Unchanged, and never re-exported from the ports entry (A2: do not reuse `shiftworkcore` as a lifecycle engine). |

The barrel does **not** export:

- `client.ts`: `OpenAICompatible`, `Usage` with `MEASURED`/`UNREPORTED`/`UNCHECKED` verdicts. `skilldraft.ts` uses it
  internally.
- `tokenledger.ts`: transcript usage with omission reasons and request-id dedupe.
- `storage/lock.ts`, `skillhost.ts`, `workplan.ts`, `jobbudget.ts`, `mcp/*`.

The Python package's `bantamkit/__init__.py` exposes a different, hand-written surface: `Agent`, `AgentResult`,
`MaxTurnsExceeded`, `ToolDef`, `ModelClient`, `OpenAICompatible`, `Usage`, `structured`, `StructuredOutputError`,
`CritiqueGate`, `LoopGuard`, `FileAccessGraph`, `Memory`, `MemoryStore`, and others.

**Finding.** Today neither runtime has a provider-neutral runner contract:

- The TS barrel has no runner at all.
- The Python `Agent` is an OpenAI-compatible tool loop with no cancellation or timeout port.

The only MCP SDK importers are `mcp/server.ts` and `mcp/transport.ts`; `workplan.ts` and `repomap.ts` only mention it
in comments. So the pure modules already avoid host SDKs, and B1 must keep it that way (R1.3).

## 3. Decision

1. **Add one new entry point, `bantamkit-mcp/ports`**, in `runtime-ts/src/ports/`, exported through a new
   `package.json` `exports` subpath `"./ports"`. It contains only:
   - the interfaces in §4;
   - the value types and error codes in §5;
   - `PORTS_VERSION`;
   - two reference implementations: `FakeRunner` (§6) and a file-backed set of default adapters over the existing
     memory, assets and event-log code.
   The root barrel `"."` stays byte-for-byte compatible. It gains nothing, so the 141/28 names keep their 1.0.0
   meaning.
2. **Ports are structural TypeScript interfaces with no runtime imports outside `ports/`.**
   - Adapters live in `ports/adapters/` and may import the existing core modules.
   - Interface modules import nothing but other interface modules.
   - Nothing in `ports/` imports `@modelcontextprotocol/sdk`, `node:*` (except inside `ports/adapters/`), ex-workflow,
     or `shiftwork*.ts`.
3. **Python business logic is generated, never hand-written.** The interface-free parts of `ports/` go through Crabpot under the
   existing host file, into `runtime-py/src/bantamkit/_generated/ports/`. Those parts are the value types, error
   codes, `FakeRunner`, result validation and the deterministic clock. Python consumers get `bantamkit.ports`. The
   existing hand-written `bantamkit.Agent` is not ported or reimplemented, and stays the old API. Where Crabpot refuses
   a construct, the task records it on the charter as a new prerequisite. It does not fall back to a hand port.
4. **No workflow decisions in ports.** The ports carry no scheduler, no dispatch selection, no budget admission, no
   gate verdict and no approval. Those belong to ex-workflow (E in A2). A port reports facts, and it may refuse on a
   host safety limit (A2: "may refuse execution but cannot make a policy accept or advance a task").

## 4. Minimal stable port set (sketches)

Every port method that does I/O returns a `Promise` and takes an optional `CallOptions` (§5.3). Every result is a
plain JSON-compatible object (a `PyValue` subset), so it compiles through Crabpot and crosses process boundaries.

```ts
// ports/common.ts
export const PORTS_VERSION = '1.0.0';          // the semver of this contract, separate from the package (§7)

export interface CallOptions {
  signal?: AbortSignalLike;                      // cancellation, §5.4
  deadlineMs?: number;                           // absolute, from Clock.nowMs(), §5.4
}
export interface AbortSignalLike {               // structural, so no DOM/Node type import
  readonly aborted: boolean;
  readonly reason?: unknown;
  addEventListener(type: 'abort', fn: () => void, opts?: { once?: boolean }): void;
  removeEventListener(type: 'abort', fn: () => void): void;
}
export interface Provenance {
  source: string;                                // e.g. 'bantamkit.memory/project', 'host:claude-code'
  observedAtMs: number;
  revision?: string;                             // content digest or VCS revision when known
}
export interface Clock { nowMs(): number; }                       // deterministic in tests
export interface IdSource { next(prefix: string): string; }      // deterministic in tests
```

### 4.1 Context and memory

```ts
export interface ContextQuery { text: string; limit?: number; scopes?: string[]; }
export interface ContextItem { name: string; type: string; description: string; body: string;
                               score: number; provenance: Provenance; }
export interface MemoryProposal { name: string; type: string; description: string; body: string;
                                  keywords?: string[]; }
export interface ContextMemory {
  recall(q: ContextQuery, o?: CallOptions): Promise<ContextItem[]>;
  /** Records a proposal. Never mutates an active profile, approval, dispatch or budget (A2). */
  propose(p: MemoryProposal, o?: CallOptions): Promise<{ accepted: boolean; name: string; reason?: string }>;
}
```

The default adapter wraps `Memory` and `MemoryStore`. `propose` maps to the existing save path, with the same
dedupe and budget refusals.

### 4.2 Skill catalogue

```ts
export interface SkillRef { id: string; version: string; digest: string; }
export interface SkillMaterial { ref: SkillRef; text: string; provenance: Provenance; }
export interface SkillCatalogue {
  list(o?: CallOptions): Promise<SkillRef[]>;
  get(ref: Pick<SkillRef, 'id'> & Partial<SkillRef>, o?: CallOptions): Promise<SkillMaterial>;
}
```

The default adapter wraps `assets.loadSkill`. A requested `version` or `digest` that does not match fails with
`not_found` rather than serving other material.

### 4.3 Execution and observation (the runner)

```ts
export interface Capabilities {
  structuredOutput: boolean; tools: boolean; cancellation: boolean;
  usageReporting: 'measured' | 'partial' | 'none';
  isolation: 'none' | 'process' | 'worktree';    // declared; proving it is C1
}
export interface Invocation {
  id: string;                                    // caller-chosen idempotency key
  instructions: string;                          // brief text; Bantamkit does not synthesize it (A2)
  input?: PyValue;
  outputSchema?: PyValue;                        // JSON Schema; validated by OutputValidator, §5.5
  limits?: { maxTurns?: number; timeoutMs?: number };
  metadata?: Record<string, string>;             // opaque to Bantamkit; never interpreted
}
export type Outcome = 'succeeded' | 'invalid_output' | 'cancelled' | 'timed_out' | 'failed' | 'unknown';
export interface InvocationResult {
  invocationId: string;
  attemptId: string;                             // one per real execution, A2 C4 identity #2
  outcome: Outcome;
  output?: PyValue;                              // present only when outcome === 'succeeded'
  rawOutput?: string;                            // kept for invalid_output diagnosis
  error?: PortErrorData;                         // present for every non-success outcome
  usage: UsageObservation;                       // always present; may say 'missing' (§4.5)
  startedAtMs: number; endedAtMs: number;
  artifacts: ArtifactRef[];
}
export interface Runner {
  readonly name: string;
  capabilities(): Capabilities;
  invoke(inv: Invocation, o?: CallOptions): Promise<InvocationResult>;   // never rejects for outcome errors, §5.2
}
```

### 4.4 Artifact and log storage

```ts
export interface ArtifactRef { key: string; digest: string; bytes: number; provenance: Provenance; }
export interface ArtifactStore {
  put(key: string, data: string, o?: CallOptions & { expectedDigest?: string | null }): Promise<ArtifactRef>;
  get(ref: Pick<ArtifactRef, 'key'> & Partial<ArtifactRef>, o?: CallOptions): Promise<{ ref: ArtifactRef; data: string }>;
}
export interface LogSink {
  append(event: string, detail: Record<string, PyValue>, o?: CallOptions): Promise<void>;
}
```

- `put` is immutable-or-CAS. When `expectedDigest` is `null`, the call means "must not exist". A mismatch fails
  with `conflict`.
- The default `ArtifactStore` is a single-host file store. Its doc must state atomicity: a temp-file write plus
  rename. It must also say what it does not offer: no cross-host fencing (A2 persistence row).
- The default `LogSink` wraps `EventLog`, including its cap behavior.
- Generic leases and fencing are **not** in B1. A2 assigns them to B1/C3 only "after measured contract", so they
  wait for C3.

### 4.5 Usage measurement

```ts
export type UsageStatus = 'measured' | 'partial' | 'missing' | 'estimated';
export interface UsageObservation {
  status: UsageStatus;
  inputTokens?: number; outputTokens?: number;
  cacheReadTokens?: number; cacheWriteTokens?: number;
  turns?: number; wallclockMs?: number;
  model?: string; provider?: string;
  requestIds: string[];                          // for dedupe downstream (C2)
  omissions: string[];                           // e.g. tokenledger OMIT_* reasons
  source: string;
}
export interface UsageMeter {
  observe(attemptId: string, requestIds: string[], o?: CallOptions): Promise<UsageObservation>;
}
```

- **A missing number is absent, never `0`.** This is the `tokenledger` rule: "malformed missing usage not zero".
- A failed or cancelled attempt still reports whatever usage was observed (A2 usage row).
- The meter applies no admission logic and no corrections.
- The default adapter maps `tokenledger.read` and `client.Usage` verdicts:
  - `MEASURED` becomes `measured`.
  - `UNREPORTED` becomes `missing`.
  - `UNCHECKED` becomes `partial`.

### 4.6 The bundle

```ts
export interface Ports {
  version: string; clock: Clock; ids: IdSource;
  memory?: ContextMemory; skills?: SkillCatalogue; runner?: Runner;
  artifacts?: ArtifactStore; log?: LogSink; usage?: UsageMeter; validator?: OutputValidator;
}
```

Every port is optional, so a host can supply only what it has. A missing port is reported as missing. It is never
replaced by a silent stub (see the `unsupported` code in §5.6).

## 5. Semantics

### 5.1 Invocation

- `Invocation.id` is the idempotency key.
- A runner that sees an `id` it already finished returns the same `InvocationResult` unchanged. It does not run the
  invocation again.
- A real re-execution needs a new `id`. The new run has a new `attemptId`, and its cost counts separately (A2 C4:
  "a real new execution is a new attempt and cost").
- Bantamkit never retries an invocation on its own. A2: no automatic retry of ambiguous side effects.

### 5.2 Result, not throw

`invoke` resolves for every outcome in §4.3. It rejects only on a programming error. The only such case is a
malformed `Invocation`, which raises `PortError('bad_request')` synchronously before any execution. Outcomes:

| Outcome | When | `output` | `error.code` |
|---|---|---|---|
| `succeeded` | provider returned, and the output validated (or there was no `outputSchema`) | set | none |
| `invalid_output` | provider returned, but validation failed after the runner's own bounded repair attempts | absent | `invalid_output` (with `details.errors`) |
| `cancelled` | `signal` aborted before a terminal provider answer | absent | `cancelled` |
| `timed_out` | `deadlineMs` or `limits.timeoutMs` passed | absent | `timeout` |
| `failed` | the provider or transport errored, or the capability is unavailable | absent | `provider`, `transport` or `unsupported` |
| `unknown` | the runner cannot tell whether the side effect happened (for example, a crash after launch) | absent | `unknown` |

`unknown` exists so that a host can block for operator reconciliation (A2 C4). A runner must never map `unknown` to
`failed`.

### 5.3 Capabilities

- `capabilities()` is synchronous and pure.
- The caller checks the capabilities before it relies on one. When an invocation asks for something the runner
  lacks, `invoke` returns `failed` / `unsupported` and does not run. Examples: an `outputSchema` when
  `structuredOutput` is false, or a `signal` when `cancellation` is false. It never degrades silently.

### 5.4 Cancellation and timeout

- `signal` follows `AbortSignal`'s structure, which Node has natively. Python gets a generated class of the same
  shape.
- When `signal` is already aborted at the call, the result is `cancelled`, no execution happens, and usage is
  `missing` with `turns: 0`.
- The effective deadline is the smaller of `deadlineMs` and `startedAtMs + limits.timeoutMs`. Both are measured on
  the injected `Clock`.
- Timeout and cancel both stop the work best-effort and always resolve within a bounded grace period: 1000 ms of
  `Clock` time by default, configurable per adapter.
- Usage observed up to the stop is kept.

### 5.5 Structured output

- `OutputValidator` is `{ validate(schema, value): { ok: true } | { ok: false; errors: string[] } }`.
- The default implementation is `pyjsonschema.validate` with `contract.extractJson` for text answers. Error strings
  follow `schemaRetryFeedback`, so both runtimes produce identical bytes.
- A host can inject a canonical validator: ex-workflow B2 owns the workflow schema (A2 validation row). Bantamkit
  ships no workflow schema.

### 5.6 Errors

```ts
export type PortErrorCode = 'bad_request' | 'unsupported' | 'not_found' | 'conflict' | 'cancelled' | 'timeout'
  | 'invalid_output' | 'provider' | 'transport' | 'unknown';
export interface PortErrorData { code: PortErrorCode; message: string; retryable: boolean; details?: PyValue; }
export class PortError extends BantamError { readonly data: PortErrorData; }
```

- Codes are closed for a major version. Adding a code is a **minor** change, and consumers must treat an unknown code
  as `unknown`.
- `retryable` is a hint about the fact ("the provider said 429"). It is not a retry decision.

### 5.7 No workflow state

- Ports receive only what the caller passes, and they mutate nothing the caller owns.
- An `Invocation` and the objects it reaches are treated as read-only. The fake runner deep-freezes them in tests to
  prove this.
- No port reads or writes `.shiftwork/` or the v1 checkpoint.

## 6. The fake runner and the host adapter

- **`FakeRunner`** is pure, deterministic and generated to Python. It is constructed from a script: a list of
  scripted steps per `Invocation.id`, for example `{ answer: '…', usage: {…} }`, `{ throw: 'provider' }`,
  `{ hang: true }` or `{ usage: null }`. It drives every row of §5.2 under an injected `Clock`.
- **Minimal host adapter: `OpenAICompatibleRunner`.** It wraps the existing `client.ts` `OpenAICompatible`, which
  has a TS twin, so no new dependency is needed. It declares `cancellation: true` (it aborts the HTTP request),
  `tools: false` and `isolation: 'none'`. Its usage status comes from the client's verdict.
- **Claude Code and the MCP host are not runners in B1.** The MCP server cannot launch or cancel a host subagent. It
  answers tool calls. This missing host capability is recorded here, as the issue requires. It is also listed as an
  open item for C1 in the plan.

## 7. Semver and parity contract

- `PORTS_VERSION` is the contract's own semver. It starts at `1.0.0` when the gated tasks land, and it is
  independent of the package version.
  - **Major:** a removed or renamed member, a changed meaning, or a narrowed accepted input.
  - **Minor:** an added optional member, an added `Outcome` or `PortErrorCode`, or a new port.
  - **Patch:** docs or bug fixes that keep the shape.
- The package version follows normal semver. Raising `PORTS_VERSION`'s major forces a package major.
- **API snapshot.** A checked-in `docs/adlc/ports-api.json` lists every exported name and its kind from
  `bantamkit-mcp/ports`. A test fails on any difference that is not paired with a version bump of the right class.
- **Parity.** Each `FakeRunner` row and every default-adapter value type has a fixture under
  `tools/conformance/fixtures/ports/`. Both runtimes run the fixture through the existing `tools/conformance/run.mjs`
  harness as a new `ports` suite. Results must be byte-equal after `dumpJson`.
- Where the Python side cannot express something (for example, `AbortSignal` listeners on a synchronous path), the
  difference is listed in the suite as a named, owner-approved divergence. It is never skipped quietly. Under the
  single-source definition, cost alone is not a reason to rule a difference.
- **Target-specific I/O.** Only `ports/adapters/*` touch the filesystem, network or clock. The TS adapters use
  `node:*`. The Python adapters are generated through existing Crabpot `[[adapter]]` rows, each with its stated "why".
  Dependency injection is constructor injection of `Ports` members, with no globals and no module-level singletons.

## 8. Where the MCP and CLI adapters sit

```
host (Claude Code, ex-workflow outer adapter, other)
        │ injects Ports
        ▼
bantamkit-mcp/ports  ── interfaces + FakeRunner + value types   (pure; generated to Python)
        ▲                         ▲
        │ implements              │ implements
ports/adapters/*  (file memory, assets catalogue, EventLog sink, file artifact store, tokenledger meter,
                   OpenAICompatibleRunner)                       (target I/O)
        ▲
        │ call the same shared core (memory/*, assets, eventlog, tokenledger, client)
mcp/server.ts (MCP tools)      cli.ts / memory/cli.ts (CLI)      shiftwork.ts (legacy L, untouched)
```

- MCP and CLI remain adapters over the shared core. They do not route through `ports/`, and `ports/` does not import
  them.
- If an MCP tool later needs a port, it constructs the default adapters. The dependency points one way only.
- `shiftwork.ts` keeps its v1 contract and never imports `ports/`. A C4 facade, if one is built, may read ports
  results. Building it is not B1's job.

## 9. Consequences

- One new subpath, one new directory and one new conformance suite. Root API unchanged; Python gains
  `bantamkit.ports` as generated code.
- ex-workflow can build its B2/C1 outer adapter against `bantamkit-mcp/ports` by structural typing alone. Its
  dependency is a peer or dev type dependency, and Bantamkit has no reverse dependency.
- Deferred, with its issue:
  - leases, fencing and CAS beyond single-host files (C3);
  - real isolation proof (C1);
  - receipt identity linkage (C2);
  - legacy migration (C4);
  - B4 compiler-consumption changes.

## 10. Alternatives rejected

- **Export ports from the root barrel.** That mixes the 1.0.0 surface with an experimental one, so an API snapshot
  cannot separate them.
- **Promote `shiftworkcore` as the execution port.** A2 rules this out: it contains workflow judgments.
- **Hand-write Python ports.** The issue's "Out of scope" section forbids duplicating hand-written Python domain
  logic.
- **Ship Claude Code as a runner now.** The MCP server cannot launch or cancel a host subagent, so it would be a
  fake capability.
