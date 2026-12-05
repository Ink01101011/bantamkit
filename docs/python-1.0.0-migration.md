# Python 1.0.0 migration note

← [README](../README.md) · [Install](install.md) · [Porting](porting.md)

In 1.0.0 the PyPI package runs Python generated from the npm package's TypeScript (`bantamkit/_generated/`).
On a few edge-case inputs it therefore answers differently than the 0.40 releases (0.40.0 and
0.40.1, the last) did. The entries, written
from the user's side with before and after examples, are in
[CHANGELOG.md → Changed (Python)](../CHANGELOG.md#changed-python). This page maps each entry to the
case that pins it and to the `docs/porting.md` section that records the change.

**How each row was settled (J90-D, #333).** One probe per entry was run three times on the same
input: on the released 0.40.0 source (a worktree at tag `v0.40.0`), on this tree, and on the
Node build. An entry is listed only when 0.40.0 gave the "before" answer. The last release is
0.40.1: from 0.40.0 it changed only the host install (`hostinstall.py`, `hostinstall.ts`) and the
version number (`git diff v0.40.0 v0.40.1 -- runtime-py/src runtime-ts/src`), and J90-RR found it
gives the same "before" answers, so the rows were not re-measured on it. Earlier releases were
not checked. Rows 1–14 ran on CPython 3.12.13. Rows 15–17 ran on
3.11.15, 3.13.18 and 3.14.10, each interpreter for both sides, with the same probes. Rows 18–25
(23 and 24: J93-4R; 25: J93-4S), rows 26–36 (J93-D), rows 37–40 (J93-RF), rows 41–63 (J94-D), row 64 (J94-OF), row 65 (J95-3), row 66 (J95-1C), row 67 (J95-4), row 68 (J95-5), row 69 (J95-6) and the added inputs of row 8 (J90-RF) ran on 3.12.13 and Node v26.13.0. In every row the after
answer equals Node's, except row 13 (a ruled difference), row 16, where `--suite shiftwork`
compares Node's sentence and this probe did not run Node, row 40, a Python-only input (Node
takes JSON, which has no tuple), and row 63, where `evidence_ids({})` raises `TypeError` on both
sides with each runtime's own sentence. In row 10 Node's answer changed as
well: both runtimes moved to one new sentence.

| # | change | pinned by | recorded in `docs/porting.md` |
|---|---|---|---|
| 1 | log-segment JSON numbers read as doubles | `--suite storage-log` (the G2 rows) | *The event log, the token ledger and the log segment* |
| 2 | cold-index tf sums past 2^53 rounded | `--suite storage-cold`: `J90-RF a cold query summing tf rows past 2^53 adds them as doubles (migration entry 2)` and a literal per side | *The last speed gap and what the hand-written Python got wrong* |
| 3 | price-table JSON numbers are doubles | `--suite pricing` | *Pricing and the job budget* |
| 4 | work-plan refusals spell numbers as JS | `--suite ts2py`: `adversarial/touches/1e21`, `adversarial/touches/1e-7`, `adversarial/touches/int-beyond-2^53` (`fixtures/workplan-cases.json`) | *Generated modules* (the workplan table) |
| 5 | work-plan priorities past 2^53 tie | `--suite ts2py`: `adversarial/priority/2^53-plus-one-ties-in-js` | same |
| 6 | a node with no `id`: refusal, not `KeyError` | `--suite ts2py`: `ts/shape-no-id`; the tool's `KeyError` by `--suite workplan` `tool/no-id` | same |
| 7 | price-table directory or empty path: `PriceTableError` | `--suite pricing`: `load: a-directory.json`, `load: the empty path` and its literal per side | *Pricing and the job budget* |
| 8 | `format_micros(-1)`, `(0.5)`, `(10**30)` | `--suite pricing`: `format_micros outside its contract: -1, 0.5, 10**30` and its literal per side | same |
| 9 | an empty `<log>.1.gz` counts as skipped | `--suite storage-log` | *The event log, the token ledger and the log segment* |
| 10 | one "not JSON" sentence for cold-index files | `--suite storage-cold`: `J90-3F a ColdIndexError for a manifest, segment or shard that is not JSON — one sentence, no parser wording` | *The cold index, retention and the tiers* |
| 11 | retention / skill-audit switches trimmed as JS | `--suite storage-retention`: `J90-3 the BANTAMKIT_RETENTION switch is read through JS trim` | same |
| 12 | dotless / dotted *i* and long *s* in a relative date | `--suite dream`: `` `tonight` spelled with U+0131 (dotless i) ``, U+0130, U+017F | *The dream* |
| 13 | config crashes become refusals (Node differs, ruled) | `--suite recall-strings`: `RULED: config outside the reader's language — <document>` with `J89-5b outcome bit per side: <document>` | *Three crashes ruled, and a digit fixed* |
| 14 | U+2028 / U+2029 / U+0085 kept, control characters read in fact files | `--suite ts2py-codec`: classes `yaml11-breaks`, `pyyaml-refuses` | *The fact-file codec* |
| 15 | argparse wording on 3.11 / 3.13 / 3.14 | `--suite cli` `install-bad-host`; `--suite memorycli` `bad-choice`, `list-bad-filter` (run with `--python` per interpreter) | *CPython 3.13 and 3.14 answer 3.12's answers* |
| 16 | checkpoint JSON sentence on 3.13 / 3.14 | `--suite shiftwork`: `unparseable-checkpoint` | same |
| 17 | date sentences on 3.14 | `--suite recall-strings`: `load_grants over the config family` | same |
| 18 | the lock file is `0o644` | `--suite storage-lock`: `the permission bits of a held lock file (umask 022)` and its literal per side | *The lock and the hot index* (Settled before generation, J90-1F) |
| 19 | stale temps of a killed writer deleted | `--suite storage-index`, `storage-cold`, `storage-retention`: the three `J90-3F … removes … stale temps` cases | *The cold index, retention and the tiers* (Fixed (J90-3F): the temps a killed writer left) |
| 20 | a store through a dangling symlink: new index file name | `--suite storage-index`: `J90-3 a source through a dangling symlink keeps the link as spelled (realpath and sha16)` | *The lock and the hot index* and *The cold index, retention and the tiers* (Settled: a source through a dangling symlink) |
| 21 | hand-edited hot-index heads and shards read as Node reads them | `--suite storage-index`: the `J90-1 a head whose lens_total holds 1.0 …`, `… full_at … lowercase …` and `a postings shard whose run length is 1.0 …` cases | *The lock and the hot index* (Settled before generation, J90-1F) |
| 22 | retention drops a job doc whose `file` is absolute | `--suite storage-retention`: `J90-RF compaction drops a job doc whose file is absolute (joined under the root, as path.join joins)` and its literal per side | *The cold index, retention and the tiers* (Python answers that moved to Node's) |
| 23 | a checkpoint path holding `..` is resolved before its repo root is found (relay probe cwd, follow-up brief root) | `--suite shiftwork`: `ruled-j93-4/repo-root-of-a-checkpoint-path-with-dot-dot` and `…-for-a-follow-up`, each with its literal per side | *The G5 divergences settled before generation* (J93-4R), and the divergence table row `shiftwork` — a path through `..` |
| 24 | a draft's write error quotes the path as given | `--suite shiftwork-draft`: `ruled-j93-4/draft-error-path-checkpoint-under-a-file` and `…-brief-under-a-file`, each with its literal per side | same |
| 25 | a follow-up `brief_path` ending in a separator is refused as not a file | `--suite shiftwork`: `ruled-j93-4/follow-up-brief-with-a-trailing-separator`, `…-with-two-trailing-separators` and `…-naming-a-directory-with-a-trailing-separator`, each with its literal per side | same (J93-4S) |
| 26 | a library caller's argument of the wrong kind (`handoff_patch`, `follow_ups`, a follow-up item, `agreements`) is refused and nothing is written | `--suite shiftwork`: `settled/handoff-patch-*`, `settled/follow-ups-*`, `settled/agreements-*` (J93-1 groups 1–4), each with its literal per side | *The G5 divergences settled before generation* (J93-2) |
| 27 | a follow-up `id` that is a list, an object, a repeated number or missing: `nodes[3].id must be a string` | `--suite shiftwork`: `settled/follow-up-id-*` (groups 5–6) | same |
| 28 | a follow-up `depends_on` / `touches` of the wrong kind is refused by the schema, not read as characters; a non-string `depends_on` item is `nodes[3].depends_on must be a list of strings` | `--suite shiftwork`: `settled/follow-up-depends-on-*`, `settled/follow-up-touches-*` (groups 7–8; J93-2F) | same |
| 29 | `agreements.adopt` / `retire` of the wrong kind: refused by name | `--suite shiftwork`: `settled/agreements-adopt-*`, `settled/agreements-retire-*` (group 9) | same |
| 30 | a NUL or lone surrogate in a checkpoint path: `checkpoint unreadable: its path holds …` | `--suite shiftwork`: `settled/checkpoint-path-with-*` (group 11) | same |
| 31 | a relay probe holding a NUL or lone surrogate: refused at `clock_in` and at `clock_out` | `--suite shiftwork`: `settled/relay-probe-with-*`, `…-at-clock-out` (group 13; J93-2F) | same |
| 32 | a draft write refuses a path or text it cannot write | `--suite shiftwork-draft`: `settled/write-*` (groups 14, 16) | same |
| 33 | a non-finite figure on the ledger refuses a capped candidate; an uncapped dimension is not read | `--suite shiftwork`: `settled/ledger-candidate-spent-is-*`, `…-wallclock-nan-uncapped` (group 15; J93-2F) | same |
| 34 | the job budget spells a sum past 2^53 as JavaScript does (`…740000`, not `…740992`) | `--suite shiftwork`: `settled/ledger-job-budget-past-2-53` | same; the answer moved at G1 (*Pricing and the job budget*) |
| 35 | the review hint reads a hand-edited ledger as JavaScript does (`thread` `5`, a writer of unit `"5"`) | `--suite shiftwork`: `ruled-j93-3/review-hint-*`, each with a literal per side | same (J93-3) |
| 36 | the roles a draft declares are sorted by UTF-16 code unit | `--suite shiftwork-draft`: `ruled-j93-3/declared-roles-sort-by-utf16-code-unit` | same (J93-3) |
| 37 | a `job.budget` limit written `100000.0` / `3.0` answers `100000` / `3`, `affordable 1` | `--suite jobbudget`: `double: a token limit written 5.0`, `checkpoint limit 5.0: job.budget.<dim> = 5.0` and the `checkpoint limit 5.0 spelled:` literals per side | the divergence table row `jobbudget` / `shiftwork_plan` — a limit spelled `5.0` (J87-1G); the answer moved at G1 (*Pricing and the job budget*) |
| 38 | a `job.budget` limit `9007199254740993` answers `9007199254740992.0` | `--suite jobbudget`: `double: a token limit above 2**53` and `literal: double: a token limit above 2**53 (view)` | the divergence table row `jobbudget` — beyond 2^53 (J87-1F); G1 |
| 39 | a ledger `tokens` of `Infinity` / `NaN` counts 0 (`spent.tokens 0`, `affordable null`, `clock_in` briefs), not `OverflowError` / `ValueError` | `--suite jobbudget`: `hand-edited: a bare Infinity token figure counts 0`, `… NaN …` and their literals per side | the divergence table row `jobbudget` — a hand-edited ledger (J87-1F); G1 |
| 40 | six non-JSON Python inputs 0.40 answered by accident answer otherwise, and eight `TypeError`s are worded `shiftwork takes JSON values; <type> is not one`; a tuple or a set where 0.40's `draft` tested `isinstance` is still refused with its sentence | `runtime-py/tests/test_shiftwork.py`: `test_non_json_python_inputs_give_mains_answers`, `test_draft_refuses_a_tuple_or_a_set_where_main_checked_isinstance`, `test_a_value_json_dumps_writes_is_tagged_as_the_json_value_it_writes` | *Shiftwork's arguments: tuples are lists, subclasses are their values* (J93-RF) and its superseding note |
| 41 | a `SKILL.md` with a nested `metadata` value: `SKILL.md frontmatter is not a readable mapping` | `--suite skill-file`: `nested metadata (was ruled): a mapping under a metadata key`, `… a block sequence under a metadata key`, and a literal per side | the divergence table row `skillfile` — a `SKILL.md` metadata value nested below one level (RETIRED, J94-4) |
| 42 | a CR or U+0085 in a frontmatter value kept as text | `--suite skill-file`: `J94-1 skill-file/parse/j94-2a-cr-in-double-quotes` and its literal | *The G6 rulings before generation* (J94-2's five, ruled 2026-11-30) |
| 43 | a line the codec does not read under an empty-valued key: not a readable mapping | `--suite skill-file`: `…/parse/j94-2b-metadata-line-the-codec-does-not-take` and its sentences | same |
| 44 | a `__proto__` metadata key dropped | `--suite skill-file`: `…/parse/j94-2c-proto-metadata-key` and its literal | same |
| 45 | a metadata key the codec cannot lex refused | `--suite skill-file`: `…/parse/j94-2d-octal-text-metadata-key`, its literal and sentences | same |
| 46 | an invalid date metadata key refused, not `ValueError` | `--suite skill-file`: `…/parse/j94-2e-invalid-date-metadata-key`, its literal and sentences | same |
| 47 | a NUL in a skill directory path: Node's `TypeError` | `--suite skill-file`: `…/dir/write-with-a-nul-in-the-name` and its literal (J94-1 item 10) | *The G6 rulings before generation*, rulings 2–4 |
| 48 | undo removes a restored backup that is a link | `--suite skill-file`: `…/dir/undo-whose-backup-is-a-symlink` (item 11) | same |
| 49 | `skills-state.json` writes 2^53 as `9007199254740992.0` | `--suite skill-file`: `…/dir/write-state-number-shapes` (item 12) | same |
| 50 | a skill-dir symlink loop skipped by the `[skill]` layer | `--suite skill-layer`: `…/store/symlink-loop-entry` (item 13) | same |
| 51 | `own_roots` collapses `..` in the cwd | `--suite skillaudit`: `…/own-roots/cwd-with-dot-dot` (item 15) | same |
| 52 | `link_path` collapses `..` and answers every shape | `--suite skill-promote`: `…/link-path/*`, six specs (items 16–21) | same |
| 53 | removing a symlinked skill removes its set-aside link | `--suite skill-install`: `…/remove-dir/a-symlinked-skill` (item 22) | same |
| 54 | install times outside years 1–9999 spelled as `toISOString` | `--suite skill-install`: `…/iso/before-year-1`, `…/iso/year-10000` (items 23, 24) | same |
| 55 | `repo_key` answers the on-disk case | `--suite skill-miner`: `…/case/repo-key-of-a-case-variant-root` (item 25) | same |
| 56 | a cwd that is a case variant of the home is no project root | `--suite skill-host`: `…/case/gather-cwd-a-case-variant-of-the-home` (ruling 25) | same, and *G6 as it stands* |
| 57 | a set-aside directory whose name holds a line feed is left out | `--suite skill-layer`: `…/store/set-aside-names-with-line-terminators` | *G6 as it stands* (Q2, ruled 2026-12-02) |
| 58 | the gate raises under an unusable `TMPDIR` | `--suite skill-draft`: `J94-7 edge: the gate under an unwritable TMPDIR`, `… a missing TMPDIR`, `… a TMPDIR that is a file`, each with its literal | same (Q4) |
| 59 | a number or boolean `evidence` / `pitfalls` read as none | `--suite skill-draft`: `J94-7 edge: a record whose evidence and pitfalls are scalars` | same (Q4) |
| 60 | tune counts printed as JavaScript prints them | `--suite skill-draft`: `J94-7 edge: tune counts that are null and bools` and `J94-7 edge: tune counts that are 2.0, -0.0 and nan` (J94-RF; `2`, `0`, `NaN`), each with its literal | same (Q4) |
| 61 | the drafts log, proposals file, audit record and hand-off file under a home with `..` or `//`: every function that builds a path under a home or top answers `path.join`'s spelling (J94-RF, run on v0.40.0's Python and this tree with homes `/a/x/../h` and `//x//`): `skilldraft.drafts_log`, `skilldraft.target_root`, `skillinstall.install_root`, `skillmine.proposals_path`, `skillpropose.handoff_path`, `skillreport.state_path`, `skillpromote.link_path` (also entry 52), `skillfile.skills_root`, `skillfile.project_skills_root`, `skillfile.backup_root`, `skillfile.state_path` and `memory.skills.skill_roots` (`skillreport.own_roots` lists only roots on disk: entry 51) | `--suite skill-draft`: `J94-7 edge: the drafts log of a home spelled …` (two) and `… a walk logs under the lexical home`; `--suite skill-miner`: `…/paths/*` (three); `--suite skill-host`: `…/paths/*` (five) | same (Q5) |
| 62 | `promoted: 0` counted as promoted | `--suite skill-miner`: `…/paths/status-line-promoted-falsy-values` | same (Q6) |
| 63 | library calls with values the npm types exclude (`evidence_ids`, `bundle_json`, `live_auto`, `draft_candidate`, `surface_key`) | J94-RF: `--suite skill-install`: `J94-RF live_auto of a non-mapping state …` (four: a list, a string, a number, a bool; `[]`); `--suite skill-miner`: `daily — draft_candidate of …` (the same four; `null`); `--suite skill-host`: `report-full — surface_key of whole floats` (`1.0`, `2.0`, `-0.0`, `nan` and a float in `skills`: `1`, `2`, `0`, `NaN`); each with a literal per side. **Not pinned**: `evidence_ids({})` and any bundle without `evidence` or `pitfalls` (both sides raise TypeError, with different sentences: `'_JsUndefined' object is not iterable` / `b.evidence is not iterable`), the `_JsUndefined` member of `evidence_ids`' set, and `bundle_json` of a tuple (a tuple cannot cross the harness); a probe only (J94-D) | same (Q4, Q6) |
| 64 | `improve_step` over a proposals record whose `evidence` is a number or a boolean reads it as none, not `TypeError` | `--suite skill-improve`: `improve_step: J94-OF evidence 5 is no evidence`, `… 1.5 …`, `… true …` (and `false`, a string, an object, `null`, which 0.40.0 already answered as Node), each with a literal per side holding it to the `[]` control | *G6 as it stands*, the G6 review's finding 4 (ruled 2026-12-04, J94-OF) |
| 65 | a touch row whose `seq` is `1e20` kept by `TouchLog.tail`; a seq counter `{"seq":3.0}` / `{"seq":1e20}` read as 3 / 1e20 by `current_seq`, not 0 | `--suite touch-log`: `J95-1B tail/a seq JSON.parse reads as a float: 1e20 and -0 (J95-3)`, `… currentSeq/3.0 (J95-3)`, `… currentSeq/1e20 (J95-3)`, each beside an integer control | *G7: the touch log rulings* (Q18, Q19, ruled 2026-12-04, J95-3) |
| 66 | reply-native and the touch summaries: `status_line` over a `reply-native.json` record not of the written shape (`lang: null` with `mode: fixed`, `parts` a string, `mode: null`, `rawLang: false`) answers `reply-native: the last record is unreadable`, not a line naming `None` / `False`; `touch.summary.cap_bytes`, `last_session_line` and `compact_line` given a lone surrogate answer (counted as U+FFFD's three bytes), not UnicodeEncodeError; `last_session_line` with a `now` that is not a ledger stamp still raises a ValueError, its sentence now quoting the stamp in double quotes (`not a ledger timestamp: "…"`) | `--suite reply-native`: `statusLine/fixed with lang null`, `… parts a string`, `… mode null`, `… rawLang false`; `--suite touch-summary`: `capBytes/a lone surrogate under the cap`, `… cut`, `lastSessionLine/an edited path with a lone surrogate`, `compactLine/an edited path with a lone surrogate`, `lastSessionLine/now not a ledger stamp` | *G7: the reply-native and touch-summary rulings* (Q8, Q10, Q11, ruled 2026-12-04, J95-1C) |
| 67 | the touch repository facts: `find_repo` from a cwd spelled in another case (case-insensitive disk) answers the on-disk top and its id, not the spelling given; `relpath` of a file spelled in another case answers its path, not None; a linked worktree whose `.git` file starts with a BOM is found, not walked past; `relpath` of a name holding a lone low surrogate answers None (as a high one did); `head_print` reads a CR inside `.git/HEAD` raw (`974a25950d4a7d79` becomes `a79a047a25032f79` on the probe's HEAD); `git` over 64 MiB of output answers None, not all of it (68,000,000 characters); a `git --version` probe that timed out is kept 60 s as `{"key", "timeout": true}`, not 600 s as `{"key", "ok": false}` | `--suite hooks`: `post-edit/file-path-in-another-case`, `post-edit/cwd-in-another-case`, `post-edit/gitfile-with-a-bom`, `post-edit/name-lone-low-surrogate`; `--suite touch-refs`: `headPrint/HEAD with a CR inside`, `git/output over 64 MiB`; `--suite touch-probe-retry` | *G7: the repository rulings* (Q1, Q7, Q13, Q14, Q15, ruled 2026-12-04, J95-4) |
| 68 | the touch graph: `touch.graph.sha16_text` of a string holding a lone surrogate, high or low, answers its hash with U+FFFD in its place (`a\ud800b` and `a\udc80b`: `05087813392efc16`), not UnicodeEncodeError; `memory_recall({file})` over a graph cache file whose prints match but whose strong entry for the file is a number or whose weak entry is a list answers (`No memory is linked to a.ts.`), not TypeError / AttributeError (finding F6, ruled 2026-12-05 as Node; `linked_names` called directly answers too since J95-F, row 73) | `--suite touch-graph`: `sha16Text/a lone surrogate`, `sha16Text/a lone low surrogate U+DC80 (J95-5)`; the F6 tool path has no suite case (J95-5 scratch `e2e/`) | *G7: the touch graph rulings* (Q8, ruled 2026-12-04, J95-5) |
| 69 | the hook at a cwd = HOME, `HOME` spelled in another case than the disk holds or NFC where the disk holds NFD: `_real_dir` answers the on-disk spelling, so the profile store and the project store are one store; with the payload's cwd spelled as the disk spells it, SessionStart no longer exports the profile into the host's native memory and Stop answers `dream-skip` (`single-layer`), not `dream-preview` (`wouldMerge: 1`); with it spelled as `HOME` is, SessionStart now exports (`nativeExported: 1`) | `--suite hooks`: `realdir/home-in-another-case/SessionStart`, `…/cwd-on-disk/SessionStart`, `…/cwd-on-disk/Stop`, the same three under `realdir/home-nfc-given-nfd-on-disk/`; `--suite storage-tiers`: `realDir/a directory spelled in another case (Q1, J95-6)`, `realDir/NFC given, NFD on disk (Q1, J95-6)` | *G7: the native resolver split* (Q1, the realDir half, ruled 2026-12-04, J95-6) |
| 70 | the hook's payload checks (J95-7, measured on v0.40.0's Python and this tree, J95-7B): no `hook_event_name` (empty stdin, a top-level array) logs `ignored` WITHOUT an `event` key, not `"event": null` (Q3); a NUL in a Read `file_path` is a missing file and nothing is logged, not an `error` record (`ValueError: stat: embedded null character in path`) (Q4); a non-string `cwd` is absent, so the arms read the process cwd and the usage event's `project` is `''`, not a spelling of the list (`"x"` for `["x"]`) (Q5) | `--suite hooks`: `J95-1 stdin/empty`, `J95-1 stdin/top-level-array`, `J95-1 pre-read/nul-in-file-path`, `J95-1 post-edit/cwd-is-an-array`, each with its literal | *G7: the hook dispatch generated* (Q3, Q4, Q5, ruled 2026-12-04; landed J95-7, generated J95-7B) |
| 71 | the hook payload holds (J95-F; v0.40.0 measured with the J95-F probe `hp/run.sh`): a payload holding `NaN` / `Infinity` is `parse-error`, not dispatched (v0.40.0 wrote the usage event, no log record) (H1); a PostToolUse `tool_name` list / object logs the usage event only, not also `TypeError: unhashable type` as `error` (H2); an `OSError` out of the mirror's save is `mirror-refused`, not `error` (`IsADirectoryError` on the probe) (H3); SessionStart after a lone-low-surrogate touch row injects the touch line (450 bytes, `touchBytes: 104`; v0.40.0 344 / 0) and the emit escapes the surrogate, not UnicodeEncodeError (H4) | `--suite hooks`: `J95-1 stdin/nan-in-the-payload`, `… stdin/infinity-in-the-payload`, `… usage-event/tool-name-a-list`, `… -an-object`, `… mirror/an-oserror-out-of-the-save`, `… session-start/after-a-lone-low-surrogate-row` | *G7: the owner rulings of 2026-12-05 landed* (H1-H4, lone-low row; J95-F) |
| 72 | `touch.repo.find_repo` of a cwd holding a NUL or an unencodable lone surrogate answers the repository above it, not None; `relpath` of a path holding a NUL answers it (`Src/a\u0000b.ts`), not None, so a PostToolUse Edit of it writes that touch row (v0.40.0: no row) | `--suite touch-refs`: `J95-1B findRepo/a cwd holding a NUL (J95-4)`, `… a lone high surrogate (J95-4)`, `… relPath/a path holding a NUL (J95-4)`; `--suite hooks`: `J95-1 f1/post-edit/file-path-holding-a-nul` | *G7: the owner rulings of 2026-12-05 landed* (F1; J95-F) |
| 73 | `touch.bashturn.changed` compares by JSON text (`true` vs `1`, `null` vs absent: changed, not `[]`); `save_turn` writes integer-like keys first (`"2"`, `"10"`, `"a"`), not `sort_keys` order; `load_turn` of a file holding `NaN` is None, not the turn, and orders integer-like keys first; `touch.recallfile.linked_names` with a non-stamp `now` or a mis-shaped entry answers, not ValueError / AttributeError / TypeError | `--suite touch-turn`: the five `(J95-4)` `changed` / `saveTurn` / `loadTurn` cases; `--suite touch-graph`: the four `(J95-5)` `linkedNames` cases | *G7: the owner rulings of 2026-12-05 landed* (F2-F6; J95-F) |
| 74 | the native resolver: the override / `autoMemoryDirectory` trimmed by JS `trim` (U+FEFF trimmed, U+0085 kept: `/x/native\u0085`, not `/x/native`; `/x/native`, not `\ufeff/x/native`); a `settings.json` holding `NaN` is no answer (None, not the directory); `bantamkit_status` `host data` with such a file `off` (v0.40.0 `on`), an override of only U+FEFF `off` (v0.40.0 `on`), only U+0085 `on` (v0.40.0 `off`); `_real_dir` of a dangling link answers the link, not its target, and of a NUL path the path, not ValueError; `_native_fact_text` escapes a lone surrogate | `--suite storage-tiers`: the six `(J95-6)` `realDir` / `nativeMemoryDir` / `nativeFactText` cases; the status lines measured over MCP stdio (J95-F scratch `hp/status.mjs`) | *G7: the owner rulings of 2026-12-05 landed* (S1-S5; J95-F) |
| 75 | Windows only, UNMEASURED there: `readdirSync` `Dirent` of any reparse point is a link; `lstatSync` is a link only where libuv's `fs__readlink_handle` reads one (a volume-mount-point junction is followed), its size the target's length; `readlinkSync` of a junction answers `C:\t`, not `\\?\C:\t`; the hook's mirror realpath is `realDir` | `runtime-py/tests/test_ts2py_rm_sync_windows.py` (faked results; the real-junction tests run where `os.name == "nt"`) | *G7: the owner rulings of 2026-12-05 landed* (W1-W3, win32 realpath; J95-F) |

**The npm side of the same ruling (J93-4R).** The owner's ruling of 2026-11-28 that moved rows 23
and 24 to Node's answer moved one npm answer to Python's: a follow-up `brief_path` through a
missing directory and `..` (`briefs/nosuch/../F1.md`) is refused as not a file, where 0.40's npm
package folded it and accepted it (CHANGELOG, *Changed (npm)*). The Python package's answer is
unchanged; `--suite shiftwork` `ruled-j93-4/follow-up-brief-through-a-missing-directory-and-dot-dot`
pins it with a literal per side. Rows 23 and 24 and this answer were measured by J93-4R (row 25 by J93-4S) on the
0.40.0 source, on cf434525 and on this tree (CPython 3.12.13, Node v26.13.0).

**The npm side of rows 26–36 (J93-D).** Where 0.40's npm package read, threw or wrote, it moved to
the same answers: `CHANGELOG.md` → *Changed (npm)*, entries 2 to 8 (rows 26 and 29–33, and four
npm-only answers: a follow-up `brief_path` holding a NUL or lone surrogate, the ledger's spelling,
a non-string `touches` item and a probe that ignores SIGTERM). Rows 27, 28, 34, 35 and 36
already had Node's answer in 0.40 (the Python package moved). The 20,000-deep checkpoint is not a
row: by ruling each runtime answers in its own way (`docs/porting.md`, the divergence table): Node
raises `RangeError`, CPython 3.13 and earlier raise `RecursionError`, and on 3.14 and later Python
reads the file and the schema refuses it (J93-RF, owner ruling 2026-11-29).

**How rows 26–36 were measured (J93-D).** The conformance specs above were run, input by input,
three ways: on the 0.40.0 source (a copy of `runtime-py` and `runtime-ts` at tag `v0.40.0`, the
TypeScript built there), on this tree, and on Node; the harness is the one `--suite shiftwork`
uses (`tools/conformance/lib/shiftwork_j93.mjs`, `j93Run`). All 107 specs (101 `settled/` and 6
`ruled-j93-3/`) gave the same answer on this tree's Python and on its Node; 78 gave a
different Python answer than 0.40.0 and 78 a different npm answer. Row 34 was also run on the tree
before G5 (`70ebd8fa`), where it already had the new answer. Rows 26 and 29 were run once more
as a script over the library calls (`clock_out` with `agreements={"adopt": "abc"}` and the others)
to read what the 0.40 call wrote.

**How rows 37–40 were measured (J93-RF).** Rows 37–39 are the three G1 job-budget answers
`docs/porting.md` rules (J87-1F, J87-1G) that this note did not list: one script called
`plan_batches` and `clock_in` on the 0.40.0 source (`git archive v0.40.0`) and on this tree over a
codefix checkpoint with each `job.budget` and ledger line of the rows. Row 40 is the J93-RF probe
of 86 non-JSON Python inputs over `clock_out` and `draft`, run on the 0.40.0 source, on `main` and
on this tree: 0.40.0 and `main` gave the same answer on all 86, and this tree gives it on 72. The
14 that differ are the six shapes of CHANGELOG entry 40 (a tuple of pairs as `handoff_patch` or
`agreements`, a set follow-up, an `int` dict key, a str-`Enum` ticket id, a `Path` checkpoint)
and its eight `TypeError` wordings. Nineteen more `draft` calls (the tuple and set refusals, and
an earlier fault winning over each) gave 0.40.0's answer on this tree, each pinned.

**How rows 41–63 were measured (J94-D).** The ten skill suites (`skillaudit`, `skill-draft`,
`skill-file`, `skill-host`, `skill-improve`, `skill-install`, `skill-layer`, `skill-miner`,
`skill-promote`, `skill-propose`) were run with their Python reference on the 0.40.0 source (`git
archive v0.40.0 runtime-py/src`, the reference's `bantamkit` imports bound to that copy) against
this tree's Node: of 2,546 cases, 2,462 passed, and every one of the 84 that failed is a row
above (`skill-improve` and `skill-propose` 0). Every J94-1 spec (279, `lib/skill_j94.mjs`) was
also run three ways, on the 0.40.0 Python, this tree's Python and Node: 31 moved from 0.40.0, and on
all 279 this tree's Python equals Node. Row 63 and the extra inputs of rows 42, 45 and 60 were a
probe script calling the public functions on the 0.40.0 source, on this tree and on Node. J94-1's
items 1–9 moved the npm package, not the Python one (`CHANGELOG.md`, *Changed (npm)*, entries 9–12),
and item 14 moved neither: both answer the user root alone, the answer the owner accepted on
2026-12-02.

**How row 64 was measured (J94-OF).** One script installed a skill, pointed its cluster at a record whose `evidence` was `5`, `1.5`, `true`, `false`, `"abc"`, `{}`, `null` or `[]`, and called `improve_step` (with `BANTAMKIT_SKILL_AUTO` `on` and unset) on the 0.40.0 source (`git archive v0.40.0 runtime-py/src`), on this tree and on Node: 0.40.0 raised `TypeError` for `5`, `1.5` and `true` (6 of 18 runs), this tree equals Node on all 18. Through `daily` the record never reaches the step on any of the three: the miner rebuilds the proposals from its pieces and drops a previous record whose `evidence` is not a list.

**How row 65 was measured (J95-3).** One script called `TouchLog.tail` over a log whose rows' `seq` were `1e20`, `-0` and `3`, `current_seq` over counters `{"seq":3}`, `{"seq":3.0}` and `{"seq":1e20}`, and `bound_body` over `--suite touch-log`'s 40-row log stamped `A\u{1F600}` / `A�`, on the 0.40.0 source (`git archive v0.40.0 runtime-py/src`), on the tree before J95-3 (fcbe56e7) and on this tree; Node's answers are the suite's. 0.40.0 answered `tail` with the `-0` and `3` rows (`json.loads` reads `-0` as the int 0) and `current_seq` 3, 0, 0; this tree answers all three rows and 3, 3, 1e20, as Node. `bound_body` gave the same bytes on 0.40.0, this tree and Node (the 20 `A�` rows folded, the 20 `A\u{1F600}` rows kept); only the tree before J95-3 folded all 40, through J88-2's generated `_is_old`, so it is not a row.

**How row 66 was measured (J95-1C).** One script (`v040probe.py`) called `frame("x'😀'y")`, `status_line` over the six record shapes of the `statusLine` specs, `cap_bytes("a\udc80b", 100)`, `cap_bytes("a\ud800bcdef", 4)`, `last_session_line` / `compact_line` over a row naming `Src/\udc80.ts` / `a\ud800.ts`, and `last_session_line` with `now` `2026-11-01T00:00:00.5Z`, on the 0.40.0 source (`git archive v0.40.0 runtime-py/src assets`), on the tree before J95-1C (015f1862) and on this tree. 0.40.0 and 015f1862 answered alike on all twelve; this tree moved the nine named in the row (`frame` and the two records already unreadable did not move).

**How row 67 was measured (J95-4).** One script (`probe.py`, and `probe.mjs` for Node) called, over a
fresh bed per side (a repository `Repo` with `Src/Main.ts` and an NFD directory, a linked worktree
whose `.git` file starts with a BOM, a `.git/HEAD` of `ref: refs/heads/a\rb\n`, a repository
holding a 68,000,000-byte blob, a `git` that sleeps 3 s), `find_repo("<d>/repo/src")`, `relpath` of
`<d>/repo/src/main.ts`, of the NFC spelling of the NFD file, of `Src/\ud800.ts` and `Src/\udc80.ts`,
`find_repo` of the worktree, `head_print`, `git cat-file -p big`, and `git_on_path` twice over the
sleeping git, on the 0.40.0 source (`git archive v0.40.0 runtime-py/src runtime-ts assets`, Node
built from it) and on this tree, CPython 3.12.13 and Node v26.13.0. Python moved on the seven named
in the row; Node moved on the NFC path, both lone surrogates and the probe record (CHANGELOG npm
entries 16 to 18); every other answer of each side stood.

**How row 68 was measured (J95-5).** `sha16_text` / `sha16Text` of `a\ud800b`, `a\udc80b` and `ab` on the 0.40.0 source (`git archive v0.40.0 runtime-py/src runtime-ts assets`, Node built from it) and on this tree: 0.40.0's Python raised UnicodeEncodeError on the first two, every other answer was `05087813392efc16` / `fb8e20fc2e4c3f24` (Node did not move). `memory_recall({file: "a.ts"})` through `Memory.recall_file` / `recallFile` over a fresh git repository whose graph cache was written by a load and then edited (`"strong":{"a.ts":5}`, `"weak":{"a.ts":["f1"]}`), on the same two sources and on the tree before J95-5 (494d1221): both earlier Pythons raised TypeError / AttributeError, 0.40.0's Node, this tree's Node and this tree's Python answered `[file] a.ts — last touched never; last commit <sha> init` and `No memory is linked to a.ts.`; the cache file was left as it was on every side. CPython 3.12.13, Node v26.13.0.

**How row 69 was measured (J95-6).** One script (`homecase3.mjs`) ran SessionStart, UserPromptSubmit and Stop through `--hook` under a scratch HOME given as `<r>/homedir` (disk `HomeDir`) and as `<r>/caf\u00e9home` (disk `cafe\u0301home`), the process cwd that home, the payload's cwd spelled as given and as on disk, a profile fact, `autoMemoryDirectory` naming a `native/` with a `MEMORY.md`, and a fresh update-check record, on the 0.40.0 source (`git archive v0.40.0 runtime-py/src assets`) and on this tree. 0.40.0 answered as the row's before (all four homes), this tree as its after, equal to Node's on every event. CPython 3.12.13, Node v26.13.0 (this tree's build).

**Every row has a case, but row 63.** Rows 2, 7 (the empty path) and 8 had none when this note was first
written; J90-RF added a two-runtime case and a literal per side for each, each red under a
mutation that restores the 0.40 answer on one side or both. Row 63 (and the `2.0` / `-0.0` /
`nan` counts of row 60) is a library caller's value no JSON input produces; J94-D ran it as a
probe and no case pins it.

**Recorded in `docs/porting.md`, not re-run here.** Several more changes in the *Generated
modules* chapter were not re-run for this note: the usage ledger's tie at the ninth decimal and
its far-future weight, retrieval's NaN ordering, the queries sidecar nested past 512, and
others. Most need an input that a user's data does not produce, or a Python caller who builds
values by hand. They stay in porting.md and are not listed as 1.0.0 changes until a probe has
run them against the last release.
