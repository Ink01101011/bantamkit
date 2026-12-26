# Status: `bantamkit_status`, its prompt, and the degraded footer

**This file is the contract.** Both runtimes emit these bytes; a conformance case compares
them. Change it here and in both runtimes, or not at all — the same rule
[eventlog.md](eventlog.md) is under.

## Why a tool result, and not a notification

The request behind this surface was "let me *see* that the server is working". The obvious
implementation — the server pushing a line at the host — **does not exist on any of the
five hosts bantamkit targets.** Measured before anything here was designed:

* Claude Code's binary carries the sentence `modern protocol revision with no unsolicited
  notification path`, and its proprietary `claude/channel` capability is gated six ways:
  the server must declare `claude/channel`; the protocol era must not be `modern`; the
  provider must be `firstParty`; the feature must be enabled; org policy must allow it; and
  the server must be named in the session's `--channels` list.
* `provider !== "firstParty"` rules out Copilot on its own, which is two of the five hosts.
* bantamkit's own host log says the same from the running side: `"protocolEra":"modern"` in
  every `Connection established` record, and ten records of `Channel notifications skipped:
  server did not declare claude/channel capability`.

So **the only surface every host is guaranteed to render is a tool result.** All three
pieces below are tool results or prompt messages. Nothing here pushes, and nothing here
declares `claude/channel`.

## The three pieces

| Piece | Invoked by | Renders |
|---|---|---|
| `bantamkit_status` (tool) | the model | the report below, as the tool result |
| `bantamkit_status` (prompt) | **a person** — a slash command in the host's own menu | the report, plus one instruction line, as a `user` message |
| `skill_audit` (prompt, #205) | **a person** — `/mcp__bantamkit__skill_audit` in Claude Code | the skill audit report and a proposed `settings.json` diff, as a `user` message — never applied ([skill-audit.md](skill-audit.md#as-a-command-and-on-a-schedule-205-job73)) |
| `skill_propose` (prompt, #206) | **a person** — `/mcp__bantamkit__skill_propose [action] [target] [level]` in Claude Code | the skill proposals, the skills waiting on the person and the installed skills, or the answer to one action (approve, reject, undo, promote, demote), as a `user` message ([skills.md](skills.md#the-command-skill_propose)) |
| the degraded footer | nobody — it rides on other tools' results | one line, **only when something is wrong** |

A tool is what the model can call; a prompt is what a person can invoke. `prompts/list` was
empty on both runtimes while both advertised `hasPrompts: true`, so the prompt is a new
surface rather than an addition to an existing list. Since #205 `prompts/list` holds two
prompts, `bantamkit_status` then `skill_audit`, in that order on both runtimes; an unknown name is
still refused with `Unknown prompt: <name>` and `-32602`. The table keeps its title: the
`skill_audit` prompt is not a status surface, it is listed here because it shares the prompt list.
**Amendment, 2026-10-28 (#206):** `prompts/list` now holds three prompts,
`bantamkit_status`, `skill_audit`, then `skill_propose`, in that order on both runtimes
(`SERVED_PROMPTS = 3`). `skill_propose` is not a status surface either.

## The report

Six lines plus the four-line storage block when healthy (see the 2026-10-16 amendment below),
`\n`-joined, no trailing newline:

*(RE-CAPTURED 2026-10-28 by job73 C14 from a live run of this tree at `67cb0a8` (#206), the same
way, with `BANTAMKIT_SKILL_AUTO` unset, which adds the last line, `skills:`. Before that,
captured 2026-10-27 by job73 A7 from a live run of this tree at `649edf4` (#205) —
both runtimes, over stdio, `tools/call bantamkit_status`, in a scratch `HOME` with no
`~/.bantamkit`, with `BANTAMKIT_RETENTION=off`, `BANTAMKIT_SKILL_AUDIT=off` and
`BANTAMKIT_INDEX_DIR=<scratch>/index`, against a two-fact project store
(`BANTAMKIT_RETENTION=off BANTAMKIT_SKILL_AUDIT=off TMPDIR=<scratch> node
.shiftwork/notes-job67/J67-7-probe.mjs <node|py> status`). Previously captured at `f780012`
 and `1928ae0`. The two captures are byte-identical except the `build` digest on
line 2, which [porting.md](porting.md) already rules divergent, the version spelling on line 2
(`0.37.0-beta.2` on the port, the PEP 440 `0.37.0b2` on the reference), and the store id in
the `usage ledger` path, which hashes the scratch directory; the scratch directory is shown as
`<project>` and the scratch home as `<home>`. **Line 3 is re-captured and
never hand-edited**: the tool count is a live claim this repo gates
(`runtime-py/tests/test_served_tool_count_records.py`), so it tracks the surface rather than
the capture date. Its current value is the one
`test_the_status_tool_is_served_and_answers_active_on_a_healthy_server` asserts against a
real server, and a marker would only hide it from the gate. **Line 6 reads the machine's
own update record**: it is one of five sentences, and which one you see depends on what the
record last held — a scratch `HOME` has no record, so it says `update: never checked.`)*

```
bantamkit Active 🟢
version 0.37.0-beta.2, build sha256:7d76bc782599961f1e8037ec9a8c59850098e93d1b9c8d7e6855090d9510c896
serving 22 tools, 3 prompts, 2 resource templates
memory: 2 facts in the project store, index 87 of 24000 bytes; bound to <project>/.bantamkit/memory
event log: off
update: never checked.
storage: core on; hooks off; host data off
index facts project: 2 docs, 3443 bytes, persisted
logs: none
touch: none
retention: off; last ran never; refused 0
read-repaired: 0 this process
usage ledger: <home>/.bantamkit/usage/c79e5e6f461683a2.jsonl (0 lines, 0 skipped)
queries: 0 of 2 facts
skill audit: off; never ran; usage adapter none
skills: off; miner never ran; drafter host agent; auto off (BANTAMKIT_SKILL_AUTO=on to opt in)
reply-native: off
```

(The Node capture; the `reply-native:` line is newer than it and was added from a run of the
Python server. With `BANTAMKIT_RETENTION` unset the retention line reads
`retention: last ran never; refused 0`, and with `BANTAMKIT_SKILL_AUDIT` unset the `skill audit`
line reads `skill audit: never ran; usage adapter none` — this scratch `HOME` has no `~/.claude`, so the
Null adapter answers — and the last line drops its `off; ` too:
`skills: miner never ran; drafter host agent; auto off (BANTAMKIT_SKILL_AUTO=on to opt in)`.
With `BANTAMKIT_SKILL_AUTO=on` the last clause reads `auto on`. All three variants were captured
on both runtimes at `67cb0a8` and are byte-identical across them.)

When something is wrong, line 1 changes and a block is appended:

```
bantamkit Degraded 🟠
version 0.37.0-beta.2, build sha256:7d76bc782599961f1e8037ec9a8c59850098e93d1b9c8d7e6855090d9510c896
serving 22 tools, 3 prompts, 2 resource templates
memory: 2 facts in the project store, index 87 of 70 bytes; bound to <project>/.bantamkit/memory
event log: off
update: never checked.
storage: core on; hooks off; host data off
index facts project: 2 docs, 3443 bytes, persisted
logs: none
touch: none
retention: off; last ran never; refused 0
read-repaired: 0 this process
usage ledger: <home>/.bantamkit/usage/5d0bab52f9bbee88.jsonl (0 lines, 0 skipped)
queries: 0 of 2 facts
skill audit: off; never ran; usage adapter none
skills: off; miner never ran; drafter host agent; auto off (BANTAMKIT_SKILL_AUTO=on to opt in)
reply-native: off
1 problem:
- the memory index is 87 bytes of a 70-byte budget, so it is full and every save is refused until it is compacted — archive or shorten facts with `bantamkit-memory compact`.
```

(It is the same 2026-10-27 capture with `--index-budget 70`. Both runtimes name
`bantamkit-memory compact` since J103-A1; the reference named `python -m bantamkit.memory compact`
before — the `index-budget-low` row of [porting.md](porting.md).)

Field by field:

| Line | Source | Notes |
|---|---|---|
| 1 | `degraded_conditions()` empty or not | `bantamkit Active 🟢` / `bantamkit Degraded 🟠`. U+1F7E2 and U+1F7E0. |
| 2 `version` | `build_identity()["version"]` | same in both runtimes ([version agreement](../runtime-py/tests/test_version_agreement.py)) |
| 2 `build` | `build_identity()["build_id"]`, or the literal `unavailable` | **the one value that is NOT comparable across runtimes** — see below |
| 3 | `len(tools)`, `SERVED_PROMPTS`, `SERVED_RESOURCE_TEMPLATES` | pluralised: `1 prompt`, `2 prompts` |
| 4 `facts` | `facts/*.md` in the **writable project store only** | `the project store could not be read` when it cannot be listed — never `0 facts` |
| 4 `index` | `stat(<store>/index.md).st_size` | `0` when the file is absent, the literal `unreadable` on any other `OSError` |
| 4 `budget` | `store.index_budget` | |
| 4 `bound to` | `store.root` of the writable project layer | the absolute path of the store the line counts (#142) — an ancestor's store or `~/.bantamkit/memory` picked up by the walk is named, not passed off as the project's own |
| 5 | `log.enabled` | `on` / `off` |
| 6 | `updatecheck.update_line(version)` | one of **five** sentences, read off `<homedir>/.bantamkit/update-check.json`. Never absent — there is no silent state. See below. |
| 7 `storage` | `storage.tiers.tiers(home, cwd)` | `storage: core on; hooks on\|off; host data on\|off` (#204, S2) — see the amendment below |
| `index` | one per memory layer whose `facts/` is a directory | `index facts <layer kind>: <n> doc(s), <bytes> bytes, persisted\|in-memory` |
| `logs` | `~/.bantamkit/hooks/hook-log.jsonl`, `~/.bantamkit/usage/*.jsonl`, `~/.bantamkit/touch/*.jsonl` | `logs: hook-log <bytes> (<n> rotated, <n> skipped)`, then one `logs: usage/* <n> file(s) <bytes> (<r> rotated, <s> skipped)` and one `logs: touch/* …` line per family that has a log; with `detail: true`, `logs: <name> <bytes> (<n> rotated, <n> skipped)` per log instead; `logs: none` when there is no log |
| `retention` | `~/.bantamkit/retention.json`, `BANTAMKIT_RETENTION` | `retention: [off; ]last ran <iso>\|never; refused <n>` |
| `skill audit` | `~/.bantamkit/skill-audit.json`, `BANTAMKIT_SKILL_AUDIT` (#205, job73 A4; the LAST line, after `queries`) | `skill audit: [off; ]never ran; usage adapter <claude-code\|none>`, `…the last record is unreadable; the next run recomputes it`, `…last ran <ts>; no report — <error>`, or `…last ran <ts> on <host>; <n> skill(s)[ (<k> in bantamkit's [skill] layer only, not in the bytes)], <b> catalogue bytes; findings <h> high, <m> medium, <l> low; <usage clause>`. The `<usage clause>` is one of `usage: none — <host> has no usage adapter, so nothing is called never-invoked`, `usage over <d> days (a proposed change needs 30)` or `usage over 30 days; <n> change(s) proposed`. The `off; ` prefix reads the AUDIT switch, not retention's. Never a condition |
| `skills` | `~/.bantamkit/skill-proposals.json`, `~/.bantamkit/skills-state.json`, `BANTAMKIT_SKILL_AUDIT`, `BANTAMKIT_SKILL_AUTO`, `BANTAMKIT_LLM_URL`/`BANTAMKIT_LLM_MODEL`, the client's `sampling` capability (#206, job73 C9/C13b; the LAST line, after `skill audit`) | `skills: [off; ]<miner>; drafter <d>; <auto>`. `<miner>` is `miner never ran`, `miner refused: <sentence>` (the proposals file exists but is not a version-1 proposals file; it is never overwritten), `miner failed at <ts>: <error>` (`OSError` for any filesystem error, else the error's class name), or `mined <ts> in <ms> ms; <n> pending, <a> of 5 auto-installed live, <q> promoted` (`?` for `a` and `q` when the state file is unreadable). `<d>` is `sampling` (the client declared it), `endpoint <model>` (`BANTAMKIT_LLM_URL` and `BANTAMKIT_LLM_MODEL` both set) or `host agent`. `<auto>` is `auto on` or `auto off (BANTAMKIT_SKILL_AUTO=on to opt in)`, off by default in 0.37.0 ([skills.md](skills.md#the-switches)). The `off; ` prefix reads the MINER's switch, which is `BANTAMKIT_SKILL_AUDIT`. Never a condition |
| `reply-native` | `~/.bantamkit/hooks/reply-native.json`, which the reply-native hook writes (#292; the LAST line, after `skills`) | `reply-native: off` (no state file); `reply-native: the last record is unreadable`; `reply-native: <mode>[ <lang>]; last <event> at <ts>: injected <parts> (<n> bytes)` (`<mode>` is `latest` or `fixed`, `<lang>` shown for `fixed` only, `<parts>` joined with `+`, e.g. `core+th`); `reply-native: <mode>[ <lang>]; last <event> at <ts>: nothing injected (<reason>)` with reason `english`, `asset-missing`, `over-budget`, `invalid-lang` (a repeat prompt under an invalid `BANTAMKIT_REPLY_LANG`, whose parts are already in the window), or `nothing to inject`; any form ends `; BANTAMKIT_REPLY_LANG=<raw> invalid, fell back to latest` when the hook saw an invalid language. Read from `~/.bantamkit/hooks/reply-native.json`, which the hook writes, never from the server's own environment. Never a condition: it cannot flip line 1. See `docs/hooks.md`, *Reply-native (#292)*. |
| `read-repaired` | `Memory.repaired` (#199 Task 6) | `read-repaired: <n> this process` |
| `usage ledger` | the first layer's `~/.bantamkit/usage/<store id>.jsonl`, and the process's missed-append count for that path | `usage ledger: <path> (<lines> lines, <skipped> skipped)`; `, <missed> missed writes` is added before the `)` only when an append could not be written — see `docs/memory.md`, *Recall by meaning* |
| problems | one `- ` line per condition, worst first | |

**Amendment, 2026-10-16 (#204): the storage block.** "Exactly six lines when
healthy" is now six plus the storage block, which follows line 6 so that no earlier line moved,
and precedes the problem block, which is still appended last. On an MCP-only host (no hook, no
native directory, no log, no retention record) and a store with facts it is four lines:

```
storage: core on; hooks off; host data off
index facts project: 1 doc, 3241 bytes, persisted
logs: none
retention: off; last ran never; refused 0
```

*Tiers.* `core` is always on. `hooks` is on when `~/.claude/settings.json`, or the cwd's
`.claude/settings.json` / `.claude/settings.local.json`, carries one of bantamkit's own hooks
(read as `--install-hooks` reads them; a file it would refuse is `off`, never an error). `host
data` is on when the native resolver (RULING Q1.2, branches 1 and 2 — no hook payload here)
answers a directory. *Index.* The report refreshes each layer's hot index as recall would; the
layer is named by KIND, never by a grant's name; `in-memory` is the spec's "index directory
unwritable" row — recall then scores from an index built per call. *Logs.* `bytes` is the live
file plus its rotated `.N.gz` segments; `skipped` is what `LogSegment.read` could not parse.
None of this is a condition: it never flips line 1, never enters `degraded_conditions()`, and
never rides the footer. Both runtimes print the same bytes; `tools/conformance/suites/storage-tiers.mjs`
compares them on four host profiles, and the `wire` status sessions compare the block too.

**Amendment, 2026-11-05: one `logs:` line per family, and `detail`.** A long-lived home
holds one usage ledger per store and one touch log per repo, and the block printed a line for
each — thousands on a busy machine. By default every `usage/<id>` ledger now folds into one line
and every `touch/<id>` log into another, after `hook-log`, which keeps its own line:

```
logs: hook-log 2048 (1 rotated, 1 skipped)
logs: usage/* 2 files 236 (1 rotated, 1 skipped)
logs: touch/* 1 file 54 (0 rotated, 1 skipped)
```

`<n>` counts the family's logs (`1 file`, `2 files`); bytes, rotated and skipped are the sums of
the per-log figures; a family with no log prints no line. `bantamkit_status` takes one optional
boolean argument, `detail` (default `false`): `{"detail": true}` restores the per-log lines
(`logs: usage/<id> <bytes> (…)`), the only form before job78. An explicit `null` is refused on
both runtimes (`bool_type`): `detail` is `bool = False`, not `bool | None`. `storage-tiers` pins both
forms per side on five profiles, a fifth (`many-ledgers`: two usage ledgers, one with a rotated
segment, and a touch log) for the plural and the sums.

### Line 6 — the update line (J57-3, 2026-09-19)

One of exactly five sentences, byte-identical across the runtimes, named constants in
`updatecheck.py` / `updatecheck.ts` and gated by
[`tools/conformance/suites/updatecheck.mjs`](../tools/conformance/suites/updatecheck.mjs):

| state | the sentence |
|---|---|
| `never` | `update: never checked.` |
| `available` | ``update: {program} {installed} is running; the package index has {latest} — run `{command}`, then reconnect the host.`` — `{command}` is the running interpreter, absolute and quoted (job66, #171; it was the bare `{program} --update`, on nobody's PATH under a GUI host): `"<sys.executable>" -E -P -m bantamkit.mcpserver --update` on the reference (without `-E` where `PYTHONPATH` is what finds the package), `"<process.execPath>" "<dist/cli.js>" --update` on the port (`docs/porting.md`) |
| `current` | `update: {program} {installed} is current as of {date}.` |
| `ahead` | `update: {program} {installed} is ahead of the package index, which has {latest}.` |
| `unreadable` | `update: the update record could not be read.` |

`{program}` is the **command**, `bantamkit-mcp` — never a package name, because the PyPI
distribution is `bantamkit` and the npm package is `bantamkit-mcp`, and a sentence naming
either could not be identical on both sides. `{date}` is the `YYYY-MM-DD` **prefix** of a
`checked_at`, sliced rather than rendered, so a machine set to another locale does not make
the two runtimes disagree.

**AMENDED 2026-09-21: *which* `checked_at`.** The record carries two kinds —
an entry's own, meaning "when THAT registry answered", and the record's, meaning "when a
writer refreshed the record as a whole". This line takes the entry's when the entry it reads
carries one, and the record's otherwise. It used to take the record's always, so a writer
that filled one key — `--update` does by construction — dated the OTHER registry's stale
number by a check that never asked it. One selection, then the single shape rule applied to
whatever was selected: a per-key stamp that is present and unparseable makes the record
`unreadable` exactly as a top-level one does. The measured reproduction and the writers'
table: [hooks.md](hooks.md), *Two stamps, and which one dates which number*.

**Nothing on this path reaches the network, and nothing here has a TTL.** The line is
decided from one file, opened once, inside `status_report`. Two writers
put the number there: the SessionStart hook's detached probe ([hooks.md](hooks.md)) and
`--update`, out of the answer it already fetched. The comparison is between the version that
is *running* and the version the record last saw, so an old record cannot manufacture a
false "you are stale": if the operator updated since, running ≥ recorded and the line goes
quiet by itself.

**A read creates nothing** — not the file, not the `.bantamkit` directory around it — and
the path resolves against the home directory and never a cwd, because a cwd-relative
`.bantamkit` is a memory store. Both halves are pinned by the conformance suite,
per side.

**Which registry the record is read from is the one deliberate difference**, and it costs a
row in [porting.md](porting.md#where-the-two-runtimes-deliberately-differ): the reference
reads `pypi`, the port reads `npm`. Everything else about the line — all five states, every
malformed shape, and the sentences themselves — is compared unruled under *both* keys.

**This is NOT a condition, and that is a ruling.** See below.

**`build` is ruled divergent.** It is a fingerprint of the executing tree and the two
runtimes are two trees — [porting.md](porting.md)'s divergence table already says exactly
this about `build_id`, and `assets_digest` is the field that is identical. Every other line
of the **healthy** report is byte-identical across the runtimes, so `status-active` compares
it with line 2's digest masked, the same way the `identity` wire session is ruled.

**Line 6 carries one condition on that sentence, and it is stated rather than assumed.** The
two runtimes read two different keys of one record (the divergence row), so line 6 is
byte-identical exactly when the record's `npm` and `pypi` entries agree about `latest` —
which is every ordinary day, and was not true on the day job56 shipped. The `status-active`
and `status-degraded` wire sessions run with `HOME` inside harness scratch and no record at
all, so both sides print `update: never checked.` and the byte comparison is honest about
what it is comparing. The five states, the sentences and every malformed shape are compared
under *both* keys by [`updatecheck`](../tools/conformance/suites/updatecheck.mjs), which is
where that surface is actually gated.

**The degraded report carries a second ruled difference, and it is not a second mask.** The
`index-budget-low` sentence — in the problem list, and in the footer when it is the worst
condition present — ends by naming a command for the operator to run, and the two installs
provide different ones; [porting.md](porting.md#where-the-two-runtimes-deliberately-differ)'s
`index-budget-low` row is the reason, and this page does not restate it. So `status-degraded`
adds a **one-way** substitution on the reference side (`refMask`, applied after the digest
mask and to the Python side only). Everything around those two spellings — the two byte
counts, the wording, the footer it rides in, and how many places it appears in — is still a
byte comparison, and a Node report that regressed into the Python spelling goes red rather
than being normalised into agreement. `status-active` deliberately carries no substitution:
a remedy that leaked into a healthy report is a failure, not something to rewrite.

It is in the report anyway because *which* bantamkit is half the question the tool exists to
answer: two endpoints registered under one name is the situation RB-P84 filed, and a version
string cannot tell them apart.

## The footer

One line, appended to **every other tool's** result, **only** when at least one condition
holds. Never on a healthy call — that is the property, and it is asserted as a pair
(present when degraded, absent when healthy), because only the pair proves it is
conditional. A footer on every result is noise, and noise trains the reader to skip it.

```
⚠️ bantamkit degraded (2): <worst condition's sentence> Call `bantamkit_status` for the full report.
```

One shape always, including for a single condition. It reaches the two kinds of result
differently, because a JSON result has no margin to write in:

* **prose replies** (`memory_save`, `memory_recall`): `reply + "\n\n" + notice`.
* **structured replies** (`validate_json`, the six `workflow_*` and the five old `shiftwork_*`
  names, `work_plan`,
  `build_identity`): a
  `"bantamkit_degraded"` key carrying the same string, **last** in key order and present
  only when non-empty. All seven advertise `additionalProperties: true`, so a key that comes
  and goes is inside the contract they already declare.
* **JSON-document replies** (`skill_audit`, `token_ledger`; job66 #124): the reply is one
  JSON document rendered as text, so the footer goes INSIDE it as the same
  `"bantamkit_degraded"` key, last, spliced in at the document's two-space indent. Every
  byte before the key is the healthy reply's. Until job66 these two took the prose shape,
  and a degraded reply stopped being parseable. Their refusals (`... failed: ...`) are
  prose and keep the prose footer.
* **`bantamkit_status` itself never carries the footer** — the report already lists every
  condition in full.

A healthy call is byte-identical to what it was before this surface existed.

## The conditions

Five, in this order — the order **is** severity, and it is load-bearing because the footer
spells out the first one.

| # | `key` | True when | Constructed in a test by |
|---|---|---|---|
| 1 | `asset-pack-missing` | `assets_root()` raises, or the resolved root is not a directory | pointing `BANTAMKIT_ASSETS` at a copied pack, then deleting it after the server is built |
| 2 | `memory-layer-unreadable` | any bound layer's `facts/` cannot be listed (`count_facts` raises) | replacing a layer's `facts/` with a regular file — `NotADirectoryError`, portable to Windows |
| 3 | `index-budget-low` | `index.md` bytes × 100 ≥ 90 × `index_budget` | building a store at a large budget, then re-binding the same root at a small one |
| 4 | `event-log-unwritable` | the log is on and `record` has already swallowed an `OSError` | `BANTAMKIT_EVENT_LOG` pointed under a regular file |
| 5 | `install-source-missing` | this install records an origin path on this machine (`install_shape` is `local-file`, `linked` or `ephemeral`) and that path is **gone** — not merely unreadable | building a real `.dist-info` with a `direct_url.json` naming an archive that was never created, or a real `node_modules/.package-lock.json` with a `file:` `resolved` pointing at one |

Row 3 has two sentences (#186). In the 90 % band, below the budget: `the memory index is
<size> bytes of a <budget>-byte budget, so the next save is close to being refused — archive or
shorten facts with <command>.` At or over the budget, where no save that adds a byte can land:
`…, so it is full and every save is refused until it is compacted — …`. Measured with
`node .shiftwork/notes-job67/J67-7-probe.mjs <node|py> status 95` and `… status 70`.

Rules that shaped the list:

* **Observed, never inferred.** No heartbeat, no timer, no last-seen timestamp. Every
  condition is a state a test can construct and then watch this report change. A condition
  that cannot be constructed is not claimed.
* **Metadata only, same rule as the event log.** No tool argument, no memory body, no
  validated output, and **no grant name**: a layer's *kind* (`project`, `extra`, `profile`)
  is reportable, the name in `extra:<name>` is not. No path appears in any sentence —
  `assets_root()` resolves differently in the two runtimes by construction, so a path would
  be a second uncomparable value to buy what `--assets-root` prints on demand.
* **90% and not 100%** for the index, because the useful moment is before the refusal. At
  100% the next `memory_save` has already failed and the operator has already seen the
  error. The comparison is integer cross-multiplication, so the two runtimes cannot land on
  opposite sides of the line through a float they rounded differently.
* **Cheap enough for every call.** One `stat` for the index, one `is_dir` for the pack, one
  `scandir` per bound layer (two to four), one field read for the log. No fact file is
  opened and no index is parsed — `Memory.index_accounting()` re-derives the index from
  every fact and is deliberately *not* on this path.

### Amendment, 2026-09-11 — AS-7(a), the fifth condition (J46-13)

Appended rather than written into the rules above, because those rules are what was said
when there were four conditions and rewriting them would hide that this one changed
something. Three corrections, in the order a reader meets them.

**1. The path rule now has exactly one exception, and `install-source-missing` is it.**
The metadata-only rule above ends *"No path appears in any sentence"*, and gives the
reason: `assets_root()` resolves differently in the two runtimes by construction, so a
path there would be a second uncomparable value bought for nothing. That reason does not
reach this condition, and the difference is not a loophole — it is the whole finding.
The path in this sentence is **not the server's own location**. It is the origin *the
installer wrote down*, it is the same string on both runtimes for the same install, and
it is the entire actionable content: AS-7's measured case is a tarball under a
`/private/tmp/.../scratchpad` that no longer exists, and a sentence saying "an origin is
missing" without saying which would be a sentence nobody can act on. Both halves are
pinned rather than promised — `install: the dangling-origin sentence names the path that
is gone`, per side, in `tools/conformance/suites/install.mjs`, over a fixture where the
two runtimes are handed the *same* origin path so the whole sentence is compared with the
path in it.

The rule is otherwise unchanged and this is not licence to add a second exception: the
other four sentences still name no path, and the reason they do not still holds for them.

**2. The remedy is a reinstall BY NAME, and that is load-bearing.** `npm update` or
`pip install -U` where a dangling `file:` install lives is a no-op *by construction* —
the origin it would refresh from is the thing that is gone. A condition whose remedy
exits 0 having changed nothing is the defect J46-4/5/6 spent three units removing, so the
sentence sends the reader at a reinstall from a registry, which replaces the install
instead of refreshing it. Pinned per side by `install: the remedy is a reinstall by name,
never an update in place`. **Known limit, stated rather than papered over:** for
`ephemeral` (an `npx` cache) the sentence is still the right instruction at the level of
the product, but the reader carries it out by changing the spec on the *host's* command
line, not by running an install where the server is — `runtime-ts/README.md#updating` has
the route per shape, and this sentence deliberately does not try to be five sentences.

**3. The cost line above is one syscall short.** `degraded_conditions` now also does
**one `stat` for the install origin**, on every call. What it does *not* do on every call
is derive the shape: `sys.path` (and `node_modules`) is walked **once per process**,
memoised, because the bytes that were imported cannot change under a running server —
only the existence of the recorded path can, and that is the half that is re-read. Both
runtimes say so in `_install_once` / `currentInstall`, and the reference counts it through
the real `distributions()` in a test.

**Where the three fields live.** The condition is the *alarm*; the facts are on
`build_identity`, which gained `install_shape` (one of `registry`, `local-file`, `linked`,
`checkout`, `ephemeral`), `install_source` and `install_source_exists`. A shape with no
origin path names the gap as `{"unavailable": <reason>}` rather than dropping the field.
`install_shape` is **location, never identity**, and is kept out of `build_id` on both
sides — mutation-checked: folding it in reddens a test in each runtime. Four of these
answers differ between the runtimes by ecosystem and each difference costs a row in
[porting.md](porting.md#where-the-two-runtimes-deliberately-differ).

### Amendment, 2026-09-19 — the update line is NOT a sixth condition (J57-3)

**A newer version is no condition.** A newer version existing on a package index is not a
fault: the server is serving correctly, and what is true is only that a newer one exists.
So line 6 never flips line 1, never enters `degraded_conditions()`, never appears in the
problem list, and **never rides the footer on another tool's result** — the footer rule at
the top of this file is the reason, in the operator's own words: *a footer on every result
is noise, and noise trains the reader to skip it.* A line that would appear on every call
for months, asking for an action the reader has already decided not to take yet, is exactly
that.

**The per-call cost of `degraded_conditions` is UNCHANGED, and that promise is the reason
this is not a condition.** The cost line above — one `stat` for the index, one `is_dir` for
the pack, one `scandir` per bound layer, one field read for the log, and (since AS-7a) one
`stat` for the install origin — still describes every syscall that function makes. **Not
one byte of the update record is opened on that path.** The record is read in
`status_report` only, when somebody asked for a report, which is once per `bantamkit_status`
call and never on the footer path that every *other* tool pays for. Had this been a
condition, the number in that list would have gone up by one `open` on every tool call in
every session — the cost the ruling was made to avoid.

Both halves are structural rather than promised: `updatecheck` is imported by
`status_report` and by nothing on the conditions path in either runtime, and the suite that
compares the two runtimes drives `decide()` directly, with no `Condition` anywhere in it.

### What the index condition does not promise

It reads the rendered `index.md`, which `MemoryStore._rebuild_index` writes on every save —
not the parse. A store whose facts were edited on disk behind the server's back has a stale
`index.md` and this reports the stale size. The condition is a **warning that the budget is
nearly spent**, not the budget check: `MemoryStore._check_index_budget` still refuses the
save and still measures the parse. The two cannot disagree about a store only bantamkit has
written.

### Amendment, 2026-12-12 — a refused grants config, reported on demand only (J103-B7)

Owner ruling 2026-12-12: a refused grants config is said out loud. A server cannot start on one
(`bantamkit-mcp: invalid memory config <path>: <reason>`, exit 1), so what `bantamkit_status` can
see is a config refused **since** the server started: the next start will refuse, and the prompt
hook recalls nothing meanwhile (`docs/hooks.md`, *A refused grants config is said to the user*).
`reportConditions` (Node) / `_report_conditions` (Python) append these after the five, on demand only:

| # | `key` | True when | Constructed in a test by |
|---|---|---|---|
| 6 | `memory-grants-refused` | the memory is layered (`Memory.layered`, not `--store`) and `loadGrants` over its binding refuses NOW | starting on `extra_stores: []`, then writing `extra_stores: ../grant` |
| 7 | `memory-grants-held` | the config is read, and it lists a store outside the project that the user's own `~/.bantamkit/config.yaml` does not list (`docs/memory.md`, *Grants*); never beside `memory-grants-refused` | `extra_stores: [../inside, ../../other]` in the project only |
| 8 | `hooks-older` | `~/.claude/settings.json` holds a hook command `<python> -m bantamkit.mcpserver --hook`, the form before 1.0.0 | writing one there |

Row 8 is `olderHooksCondition` (`updatesignal.ts`, generated for Python), on demand only for the same
cost, and its sentence names the file, the count and the command that replaces them. The sixth's
sentence is the hooks' one, `grantsRefusedNotice` (generated) over the reader's own refusal:
`bantamkit refuses this project's memory grants config, so the MCP server cannot start with it and
prompts get no recalled memory until it is fixed: invalid memory config <path>: <reason>`.

Three departures from the rules above, said rather than slipped in:

* **On demand only.** It is in the tool's and the prompt's report (line 1 turns `Degraded`, and it
  is listed last under `problems`), and **never** in `degraded_conditions` or the per-call footer:
  reading the config opens and parses a file and resolves every grant, which the footer's cost
  ("no fact file is opened") excludes.
* **It names paths: a second exception to the path rule** that the J46-13 amendment said it was not
  licence for. The reason is that amendment's own: the config path is the same string on both
  runtimes for the same project and is the whole actionable content; and the sentence is the
  reader's, which the ruling's brief says to reuse rather than reword. For the two grant reasons
  (`granted store does not exist|is not a directory: <grant> (from <path>)`) it names the grant's
  path, which the "no grant name" rule kept off this surface. **Raised with the owner** (J103-B7
  report). The footer stays path-free.
* A memory bound with `--store` reads no grants, so nothing is reported for a config beside it.

Pinned: `test_status_surface.py`
`test_a_grants_config_refused_after_startup_is_reported_in_the_hooks_sentence` and
`test_a_memory_bound_with_store_reads_no_grants_config`; `runtime-ts/test/server.test.mjs`
`a grants config refused after startup is a report condition and never a footer one` (the same
literal).

## What is deliberately not here

* **No event-log record for `bantamkit_status`.** Every other handler records the decision
  its component made; this one makes no decision, it observes. A record would be a second,
  worse copy of a state the log's own reader can see, and its `outcome` would move with the
  filesystem rather than with anything the call did. A handler
  that *falls over* is still written down.
* **No degraded field in any event-log record.** The footer is a rendering decision about
  somebody else's answer; the record is the decision the component made. Folding one into
  the other would move a byte-compared line when nothing the tool did moved.
* **No `claude/channel`, no notification, no push.** See the top of this file.
