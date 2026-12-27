# B1 plan: after 1.0.0 and the generated-runtime migration

Spec: [`../specs/B1-spec.md`](../specs/B1-spec.md). ADR: [`../adr/B1-host-neutral-ports.md`](../adr/B1-host-neutral-ports.md).

**Gate G0.** Do not start T1 until all of these are true:

1. [#318](https://github.com/Ink01101011/bantamkit/issues/318) is closed.
2. npm `bantamkit-mcp@1.0.0` and PyPI `bantamkit==1.0.0` are published.
3. The parity artifacts are attached to #318.
4. #402 merged v1.0.0 into main. Start B1 implementation from current main after the generated-runtime migration; preserve the v1.0.0 tag for T1 baselines. Verify the release artifacts and the #374 blockers before coding.

The gate unit adds T1–T10 to the checkpoint. This file does not.

Each task names the requirement IDs it satisfies, the files it may touch (`touches`) and its verify command. Tasks
are TDD: write the failing test first, then the code. Model per role follows `docs/adlc/group-b-plan.md` on
ex-workflow `feat/adlc`.

| Task | Title | Depends | Requirements | Touches | Verify |
|---|---|---|---|---|---|
| T1 | Capture 1.0.0 API baselines | G0 | R1.1, R5.1 | `docs/adlc/root-api-1.0.0.json`, `docs/adlc/root-api-1.0.0-py.json`, `runtime-ts/test/ports-api.test.mjs` (root half), `tests/python/test_api_compat.py` | `npm test -- ports-api` and `pytest runtime-py/tests/test_api_compat.py` are green on the untouched 1.0.0 tree |
| T2 | Import-graph guard (red first) | T1 | R1.3, R1.4, R1.5, R5.3 | `runtime-ts/test/ports-imports.test.mjs` | The test is red on a planted bad import in a scratch copy and green on the tree |
| T3 | Port interfaces, value types, errors, `PORTS_VERSION`, `"./ports"` subpath, API snapshot | T2 | R1.2, R2.1, R2.5, R2.7, R7.1 | `runtime-ts/src/ports/{common,memory,skills,runner,artifacts,usage,errors,index}.ts`, `runtime-ts/package.json` (`exports` only), `docs/adlc/ports-api.json`, `runtime-ts/test/ports-shape.test.mjs`, `runtime-ts/test/fixtures/ports-consumer/` | `npm test -- ports-` is green; `tsc --noEmit` passes on the consumer fixture; a deep import fails |
| T4 | `FakeRunner` and mock-runner cases | T3 | R2.2–R2.4, R2.6, R2.8, R3.1–R3.8 | `runtime-ts/src/ports/fake.ts`, `runtime-ts/src/ports/validate.ts`, `runtime-ts/test/ports-runner.test.mjs`, `runtime-ts/test/_nomutation.mjs` | All R3 cases are green, and every case calls `assertNoMutation` |
| T5 | Default adapters over the existing core | T3 | R2.1, R2.6 | `runtime-ts/src/ports/adapters/{memory,skills,eventlog,artifacts,usage}.ts`, `runtime-ts/test/ports-usage.test.mjs`, `runtime-ts/test/ports-adapters.test.mjs` | The adapter tests are green, and existing memory/eventlog/tokenledger tests are unchanged and green |
| T6 | `OpenAICompatibleRunner` and the documented host gap | T4 | R6.1, R6.2 | `runtime-ts/src/ports/adapters/openai.ts`, `runtime-ts/test/ports-openai-runner.test.mjs` | Green against the localhost stub; the charter comment is drafted for the owner |
| T7 | Generate the Python ports through Crabpot | T4, T5 | R4.1, R4.4 | `tools/crabpot/modules.json` (module registration), `tools/crabpot-bantamkit/crabpot.toml` (adapter rows only, each with a `why`), `runtime-py/src/bantamkit/_generated/ports/**` (ignored output), `tools/python-package/src/bantamkit/ports.py` (re-export only), `tests/python/test_ports_import.py` | Run `python3 tools/crabpot/build-python.py` after provisioning pinned inputs. The generated-bytes gate is green; each refusal is fixed in TS or listed for the charter |
| T8 | Conformance suite `ports` | T4, T7 | R2.8, R4.2, R4.3 | `tools/conformance/suites/ports.mjs`, `tools/conformance/fixtures/ports/*.json` | `node tools/conformance/run.mjs ports` exits 0, with both runtimes byte-equal |
| T9 | Compatibility sweep and package smoke | T5, T7, T8 | R5.2, R5.4, R5.5 | `runtime-ts/test/packaging.test.mjs`, `runtime-ts/test/install-shape.test.mjs` (add the `ports` import only) | The full `npm test`, the Python suite and every conformance suite are green; the shiftwork expected outputs and the checkpoint schema diff from the 1.0.0 tag are empty |
| T10 | Review, ADR to "accepted", handoff | T6, T9 | R7.2 | `docs/adlc/adr/B1-host-neutral-ports.md`, `docs/architecture.md` (one link line) | An independent reviewer role (not the T3–T9 author) passes it; the handoff links the pinned SHAs and test logs |

## Parallelism

After T3, tasks T4 and T5 can run in parallel: their `touches` sets do not overlap. T6 and T7 can run in parallel
once T4 is done (T7 also needs T5). T8 waits for both T4 and T7.

## Do not

- Write no code before G0.
- Do not touch `shiftwork*.ts`, `workplan.ts`, `jobbudget.ts`, `assets/schemas/shiftwork-checkpoint.json`, `mcp/*`
  or the CLIs, except for the read-only assertions listed above.
- Add no root-barrel export, no new runtime dependency, no hand-written Python domain logic, no new ex-workflow import in ports,
  no publish and no per-task PR. Push to `feat/adlc` only.
- Implement no leases, fencing or cross-host CAS; that is C3. Implement no isolation proof; that is C1.

## Open items for the owner (not blocking the spec)

1. Subpath name: the ADR proposes `bantamkit-mcp/ports`. Choose it or rename it before T3.
2. Whether `docs/adlc/ports-api.json` lives in `docs/` or in `runtime-ts/` next to the tests.
3. C1 prerequisite: no Claude Code / MCP-host runner exists, because the MCP server cannot launch or cancel a host
   subagent. This needs to go on charter #59.
