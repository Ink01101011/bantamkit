# Storage: indexes, logs, the cold tier and Retention

Issue #204, milestone 0.37.0-beta, built in job69 (commits `3fa3f06`..`f780012`, reviewed in
J69-8). Spec: `docs/superpowers/specs/2026-10-15-storage-layer-design.md`. Both runtimes carry
the same layer, `tools/python-package/src/bantamkit/storage/` and `runtime-ts/src/storage/`, and six
conformance suites compare them (`storage-log`, `storage-lock`, `storage-index`, `storage-cold`,
`storage-retention`, `storage-tiers`; see `docs/conformance.md`). Since #316 G4 the Python
modules are shims over `bantamkit/_generated/`, compiled from the TypeScript by crabpot
(`docs/porting.md`, *The lock and the hot index* and *The cold index, retention and the tiers*).

**Files stay the source of truth.** Fact Markdown and checkpoint JSON are still what you edit,
diff and commit. Every index below is derived: delete it and the next reader rebuilds it, with
nothing lost.

## Where things live

| Path | What | Who writes it | Safe to delete? |
|---|---|---|---|
| `~/.bantamkit/index/<sha16>.v6.head` | Hot-index head for one fact source | recall, lookup, every store write (write-through) | yes, rebuilt on the next read |
| `~/.bantamkit/index/<sha16>.v6.p0` to `.p15`, `.v6.d0`, `.v6.d1`, ... | 16 postings parts, and the documents in parts of 128 rows | same | yes |
| `~/.bantamkit/index/<sha16>.qterms.json` | #207's term cache: the store's queries sidecar (`~/.bantamkit/queries/<sha16>.json`) with every qdoc already tokenized, stamped with the sha1 of the sidecar bytes it came from (J72-30) | any recall of a store that has a sidecar, in both runtimes, byte for byte | yes; a cache whose sha1 is not the sidecar's is never used, and the next recall rebuilds it |
| `~/.bantamkit/cold/<name>/` | Cold index: `manifest.json`, `seg-<id>.json`, `shard-NN.json` | `memory_recall(include_archived)`, `workflow_status(search)`, Retention | yes, rebuilt from the archives on the next search |
| `~/.bantamkit/hooks/hook-log.jsonl` + `.N.gz` | The hook log and its rotated segments | the hook | the `.gz` files are history; see *Logs* |
| `~/.bantamkit/usage/<store>.jsonl` + `.N.gz` | #199's usage ledger | recall and save | it feeds ranking; do not |
| `~/.bantamkit/touch/<repo-id>.jsonl` + `.N.gz` | #200's touch log: one line per Read/Edit/Write, per fact used, per file a Bash turn changed; paths only (`docs/touch.md`) | the hook (PostToolUse, Stop) | it feeds the graph's weak half and the SessionStart summary; deleting it forgets what was touched |
| `~/.bantamkit/graph/<repo-id>.json` | #200's touch graph, a derived index (file -> facts) | the hook (UserPromptSubmit), `memory_recall({file})` | yes, rebuilt on the next load |
| `~/.bantamkit/hooks/ledger-<session>.json`, `.epoch.json`, `.late.json`, `.r0.json` to `.rf.json` | What the hooks of one session know: reads, names shown, saves; above 128 reads the reads stand in the 16 `.r` files ([Hooks](hooks.md#how-the-session-ledger-is-written)) | the hook | yes; a file already read may then be read once more. Retention's 7-day ledger rule prunes them |
| `~/.bantamkit/hooks/ledger-<session>.seq.json`, `.turn.json` | #200's per-session tool-call counter and the turn's `git status` snapshot | the hook | yes; Retention's 7-day ledger rule prunes them |
| `~/.bantamkit/hooks/git-probe.json` | #208's kept answer to "can the `git` on PATH run": `{"key","ok"}`, `key` hashing the candidate's path, mtime and size; believed for 600 s (`docs/touch.md`, *Errors*) | the hook (PostToolUse), both runtimes, byte for byte | yes; the next PostToolUse runs `git --version` again |
| `~/.bantamkit/update-check.json` | The latest versions the package indexes answered, each with its time ([Hooks](hooks.md#the-stale-install-signal-j57-4-2026-09-19)) | `--update`, the `SessionStart` background check | yes; the next check writes it again |
| `~/.bantamkit/retention.json` | When Retention last ran, and its report | the Retention child | yes; Retention then runs at the next session start |
| `<repo>/.workflow/jobs/<id>.json` (+ `.lock`) | One workflow job (`docs/workflow.md`) | the `workflow_*` tools | **no**: it is the only record of the job |
| `<repo>/.workflow/archive/<id>.json.gz` | A finished job, archived | Retention | **no**: once written, it is the only copy |
| `<repo>/.shiftwork/archive/<job>.json.gz` | A closed Shiftwork job (before 1.0.0), archived | Retention | **no**: once written, it is the only copy |
| `~/.bantamkit/skill-proposals.json` | #206's proposals: one evidence bundle per cluster of repeated work, its status, its stored draft (`docs/skills.md`) | the daily miner in the Retention child; `skill_propose` | yes, but a rejection is remembered here: deleting it lets a rejected cluster be offered again |
| `~/.bantamkit/skill-miner-cache.json` | #206's per-transcript read offsets and the pieces already mined | the daily miner | yes; the next run reads every transcript in its 30-day window again |
| `~/.bantamkit/skill-work.jsonl` + `.N.gz` | One line per job unit that ended a run on this machine: a time and two hashes (`docs/skills.md`) | `workflow_complete` | yes, but the miner then no longer counts those units |
| `~/.bantamkit/skills-state.json` | #206's installed skills: level, versions and their counts, probation, promotion, pending changes, the `events` and `surfaced` the SessionStart line reads | the daily miner, `skill_propose`, the hook (`surfaced` only) | **no**: it is what makes undo, probation, the judge and the auto caps work |
| `~/.bantamkit/skill-drafts.jsonl` + `.N.gz` | #206's drafts log: one line per draft attempt (drafter, verdict, gate reasons); never the draft text | the drafter | yes |
| `~/.bantamkit/skill-backups/<name>/<stamp>/` | #206's backup of a skill directory before every change bantamkit makes to it | the installer | **no**: undo restores from here; nothing prunes it |
| `~/.bantamkit/skill-handoff/<id>/SKILL.md` | #206's host-agent hand-off: where the agent writes a draft for `skill_propose approve` | the host agent | yes; it is removed after an install |
| `~/.bantamkit/skills/<name>/`, `<project>/.bantamkit/skills/<name>/` | #206's skills, in the Agent Skills format (`SKILL.md`, `references/evidence.md`, `references/history/v<N>.md`) | the installer; you | **no**: these are the skills; use `skill_propose undo <name>` |

`<sha16>` is the first 16 hex characters of the SHA-256 of the source directory's real path, so
two checkouts of one repo get two indexes and a symlinked path gets the same one. The index is
never written inside a store, because the project store is committed and the index must not be.

**`BANTAMKIT_INDEX_DIR`** moves both the hot indexes (`<dir>/<sha16>*`) and the cold
indexes (`<dir>/cold/<name>/`) to another directory. Nothing else moves: stores, logs and
`retention.json` stay where they are. The test runners on both sides and the conformance harness
set it to a scratch directory, so no test writes the operator's `~/.bantamkit/index`. An
operator rarely needs it; it exists so a run can be isolated.

**File modes.** A new index, archive, state or miner file is readable by you alone (`0600`). A file that
is already there keeps its mode. Logs and fact files get the usual mode of your umask.

**Lock files.** `<file>.lock` next to an index or a log, `store.lock` in a store and
`update-check.json.lock` appear while something writes and are removed after. A job's lock is made whole
through a hard link. On a disk without hard links a process killed between making it and writing it
leaves an empty lock, and calls on that job are refused for about 30 seconds.

**Who holds a lock.** Up to 1.0.0 a storage lock was an empty file, so a holder that stood still for
a while (a stopped process, a sleeping computer) could not see that it had lost it. The steps now:

1. *Take.* Create `<file>.lock` exclusively and write `<pid> <8 hex>` into it. An empty lock is
   somebody's, never one's own.
2. *Take over.* A lock whose time is more than 10 s from the clock, behind it or ahead, is replaced
   by a rename of one's own. Then, before anything is read, the temp files of what the lock guards
   are deleted, so the rename of the former holder finds nothing. Only regular files with a name
   our writers give go: `<file>.<pid>.<8 hex>.tmp`, in `facts/` `<fact>.md.<pid>.<8 hex>.tmp`.
3. *Write.* Read the file, write the temp, look: the lock is one's own and the file still what was
   read. Then rename. Otherwise, after a random pause of up to 20 ms, begin again. The 2 s wait for
   the lock is spent once per write; the later turns only try it. They go on for a second, then
   come three last ones.
4. *Without the lock* (the wait ran out): the same, and after the rename delete the other temps
   of the file and look whether one's own text stands; `index.md` is made again if a fact came in
   between. A last turn does not look after the rename: that is the write of 1.0.0, which is not
   refused, and which another writer without the lock can undo.
5. *Take back* (a save over the budget) while the file still is what this save wrote, five times at
   most. If it stays, the answer says so.
6. *Release* only one's own lock.

A write that is given up after all its turns says what it has done by then: a fact that is saved or
archived while `index.md` is not written yet. The next save writes it.

A holder that was paused undoes no write of a 1.1.0 process that took its lock over. Three things
stay open. Between the look and what follows it lies a moment, a few hundredths of a millisecond:
there a writer without the lock can come in, and before a move (`archive`, `compact`, `restore`,
`dream`) or a release, which have no temp to delete, so can one that takes the lock over. 1.0.0 makes
an empty lock, deletes whatever lock is there at its release, and neither looks nor deletes temps: a
1.0.0 process that was paused can still undo a write of 1.1.0 if its temp is newer than the takeover,
and one of 1.1.0 paused in that moment a write of 1.0.0. And only the facts, the likely-prompt
queries and the session ledger follow every step. A log is rewritten only by the holder of its lock,
but appended to with or without it. The log of tool calls (`events.jsonl`) is looked at after an append:
if another file took its place, a line that is missing there is written again. The other logs do not
look: a process that stood still for more than 10 s between opening the log and writing its line loses that
line if the log was rewritten meanwhile. (After a fold, a line that was counted and one that was lost
look the same; written again, a recall would count twice.) The proposals and the cache of the skills
begin again when the lock was lost, but do not compare what they read. An index, which can be built
again, and the state files of the update check and Retention have only the owner.

## Capability tiers (S2)

| Tier | Needs | Gives | When absent |
|---|---|---|---|
| core | an MCP client | every tool, the hot and cold indexes, the logs, Retention (started by the server) | — |
| hook | bantamkit's hooks in `~/.claude/settings.json` or the project's `.claude/settings{,.local}.json` | automatic injection, the session read ledger, Retention started at SessionStart | silently absent; core is unchanged |
| host data | a host auto-memory directory the native resolver finds | the native index | silently absent |

`bantamkit_status` names them on its storage line (`storage: core on; hooks on|off; host data
on|off`) and follows it with one `index` line per memory layer, one `logs` line and one
`retention` line. See `docs/status.md`. The `storage-tiers` suite drives every one of the 17
served tools on an MCP-only profile (no hook, no host data) to pin that tier 1 runs complete alone.

## The hot index

Recall used to parse every fact file on every call, and the hook calls it on every prompt. It
now reads a derived index. The fact Markdown files stay the only truth. A document keeps its
**row**, a number, for as long as it is there; a row that was left is given to the next new
name. The index is version 6, and all its files are named `<stem>.<suffix>`, with `<stem>` =
`<sha16>.v6`:

| file | content |
|---|---|
| `<stem>.head` | six lines: a print; one JSON object (the directory's mtime, `full_at`, the prints of all parts, the token totals, `skipped`, `loose`, `stale`, the types); then one JSON array per column, by row: `name` (`""` = a free row), `file` (`""` = `<name>.md`), `length` (BM25's, with the field boosts) and `type` |
| `<stem>.p0` to `.p15` | the postings: a print, then one line per term, `<term>`, a tab, `row,count,code,...`. `count` rows from `row` hold the term the same way. `code` is description count + 2^17 × name count + 2^34 × keywords count. A term's part is `int(sha256(term)[:8], 16) % 16` |
| `<stem>.d<n>` | 128 rows of documents: a print, a line with each file's `mtime_ns` and size, then one line per row with the whole document (or `null` for a free row) |

A **print** is the first 16 hex characters of SHA-256 over everything after its line. Every file
carries one, and the head names the print of every part. All files are UTF-8, and Node and Python
write the same bytes for the same steps, so either runtime reads what the other wrote.

Small rules, the same on both runtimes:

- A free row has the stat `"",0`, the length 0 and the type `""`, which then stands in the types too.
- The token totals count the document named `""` as well. `avgdl` is their boosted sum by the number
  of documents, rounded to 9 places.
- `skipped` gives a duplicate the reason `duplicate name '<name>': <file> holds it`; the first file by
  name order holds it. `loose`, the files whose name is no string, lists duplicates too.
- A part's terms stand as they came. In a whole build that is row by row: name, description,
  keywords. A patch puts new terms last, by row, those of one row sorted. A term that leaves one row
  and comes to another in the same patch keeps its line; one that is in no row any more has none.
- A whole build of fewer documents leaves the document parts past its last one on disk. No head names
  them, so nothing reads them; an index that grows again writes over them.

A recall reads the head (only when its file has changed since it was last read) and the postings
parts its words hash to. It parses no fact file but the ones it answers with.

- **Refresh.** `fast` compares the head's file and the source directory's mtime with what is held;
  if both stand and `full_at` is less than 600 s old, nothing else is done. Every writer bantamkit
  ships writes temp-then-rename, which moves that mtime. Otherwise, under the lock
  `<stem>.head.lock`, the files are listed and their `mtime_ns` and size compared. `full` does that
  also when the directory did not move, which catches an editor that writes in place; it is due
  600 s after the last one. Only changed files are parsed.
- **What a change writes.** The postings parts in which a term of a changed row moved, the
  document parts of the changed rows, then the head. A part nothing changed in is not rewritten.
- **The order of writes, and a crash.** All texts are made before the first is written: the
  postings parts, then the document parts, then the head that names them. A writer that dies
  before the first part leaves the old index whole. One that dies after a part and before the head
  leaves an old head beside some new parts: whoever needs such a part finds another print than the
  head names and builds the index whole. A dead writer also leaves its lock: a change waits 2 s for
  it and then goes on without it, until the lock is 10 s old and is removed. Writers without the
  lock cannot make a wrong answer, because a mixed set of files fails the print check. There is no
  `fsync`.
- **A damaged file.** The head's print is checked every time the head is read from disk, a part's
  print the first time it is read. A head that fails is no head. A part that fails is mended from
  the files: the newer head on disk is taken if there is one, else the index is built whole.
  A print does not vouch for what a hand wrote under it, so the values are looked at as well. A
  head with a value no document could have given is no head: another type, a number out of range, a
  file that is not a `*.md` name in the source's directory. A name held twice, or a document row that
  is not of the document the head names, fails too. A change or a `full` also adds up the lengths and
  builds whole when they are not the total. A wrong value of the right form (another name, another
  length) can only be told from the fact file, so a recall may meet it. A
  run of a term must be triples whose rows ascend, are there and are not free, each with a count
  and a code; if not, its part has failed. A `full_at` that is not a time in the form
  `2026-12-01T00:00:00Z` counts as older than 600 s. One that lies ahead is believed, as in 1.0.0:
  the next `full` comes 600 s after it.
- **When the index is built whole.** There is no head, or its version, kind, source or field boosts
  differ, or a print fails; more files moved than an eighth of the rows plus eight; a document
  is named `""` (no row can hold it, so it is kept apart; while it is there every change builds
  whole and recall reads the files); or more than half of over 256 rows would be free.
- **Write-through.** `save`, `compact`, `archive`, `restore`, `dream` and a recall's stamp refresh
  an existing index in the same process. Where there is no index yet they make none; the next
  recall builds it. A write-through that fails drops the in-memory copy, and the next reader reads
  the disk.
- **When the index is NOT used.** If any fact file is unreadable, a name is held by two files, or
  a name is not a string, recall and lookup read the files as before, so the answer never
  changes. That store pays the old cost on every call; `bantamkit_status` still prints its line.
- **Failure.** An index directory that cannot be written gives an index held in memory alone, and
  `bantamkit_status` prints `in-memory` instead of `persisted`.

**Beside bantamkit 1.0.0.** 1.0.0's index of a source is `<sha16>.json` with
`<sha16>.postings-NN.json` and `<sha16>.words-NN.json`. This version has files of its own and
neither reads, changes nor removes those, so there is nothing to do: the first recall after the
update builds the new index once, and a 1.0.0 that still runs on the same home, or that you go
back to, keeps using its own files. Each sees the other's saves through the directory's mtime, as
it sees any outside edit. When no 1.0.0 is left you may delete its files by hand; a 1.0.0 that
runs again would rebuild them.

**Coarse-mtime filesystems.** `fast` trusts the directory mtime. On a filesystem whose mtime
resolution is a second or more (HFS+), a second write in the same second as the index's last refresh
is not seen by `fast`, only by the next `full` refresh (at most 600 s later). That can be a save of
your own: on HFS+ a recall in the same second as a save may miss it, while its exact name is found.
APFS, ext4 and NTFS have sub-microsecond mtimes and are not affected. On macOS exFAT and FAT32 were
not affected either: a save was found 50 ms after another write. Elsewhere they may be as coarse as
HFS+. This was left as
is (J69-3 open item 2, J69-8): the stale window is bounded and the files still decide every
exact-name lookup.

### `refs` (#200)

Every document's `refs` list holds the path references its text names (a fact: description, each
keyword, then body; a `[native]` doc: description and body), as `extract_refs` finds them
(`docs/touch.md`, *References*). The touch graph reads them from the index and never parses a fact
file. `HotIndex.head_print()` (the prints of the document parts, the head's `dir_mtime_ns` and
`full_at`, dumped) is the graph's per-layer print: a body-only edit moves no posting but does move
`refs`, and so a document part's print.

## The cold tier

Facts that compaction moved to `archive/`, and jobs that Retention archived, are searchable
without being loaded on the hook path:

- **`memory_recall` with `include_archived: true`** also searches every layer's `archive/`.
  Archived matches come after the live ones, tagged `[archived]`, and are never stamped. Without
  the flag, recall is unchanged. The index is `~/.bantamkit/cold/facts-archive-<store id>/`.
- **`workflow_status` with `search: "<words>"`** searches the archived jobs of the repository, both
  kinds (`.workflow/archive/` and the older `.shiftwork/archive/`), and answers
  `matches: [{job, file, line}]`: every line (1-based) of an archived file that holds every word of
  the query, at most 50. A job file is one line, so `line` is 1 there. A finished job that is not
  archived yet is not searched. One call indexes about 64 MB of archives that are new to it, and at
  most 200,000 different words of each; `notSearched` then names the archives that were not searched
  whole, at most 50 of them. Call again for the rest; beside an archive that no further call can
  search whole (damaged, over 64 MB unpacked, or with more words than that) it says so. The index is `~/.bantamkit/cold/shiftwork-<repo id>/`.

A cold index is immutable segments plus a manifest plus 16 term-hash shards. It is read only
when one of those two calls asks, never by the hook.

## Logs

`LogSegment` is an append-only JSONL file under the shared O_EXCL lock. **No line is lost to a
rewrite (#208).** A fold, a rotation and the touch bound rewrite the live file only while the
lock is actually held (a 2 s wait that runs out skips the rewrite; the next call retries). An
append whose own wait ran out still writes, unlocked, but under a marker
`<name>.<pid>.<hex>.writing` it creates before opening the log and removes after its line is
written. The rewrite keeps the old file by a hard link `<name>.<pid>.<hex>.keep`, renames the new
body in, waits for every marker present after the rename to go (one older than 10 s is a dead
appender's and is removed; the wait is capped at 5 s), and appends what the old file grew past
what it read, read to EOF. A file system without hard links is never rewritten. A directory that
refuses the lock file (`EACCES`, `EPERM`, `EROFS`, no lock file there: a read-only usage or touch
directory) gives the lock up at once instead of waiting 2 s on every save and recall.

The hook log and the
usage ledger rotate once an append leaves the live file past 1,000,000 bytes: the live file is
gzipped whole into `<name>.1.gz` (then `.2.gz`, ...) and a fresh live file starts. Nothing is
dropped by rotation. A rotation killed before it emptied the live file leaves the rows in both; the
next rotation or fold drops them from the live file. To read a log whole, read the segments in number order, then the live
file:

```sh
cd ~/.bantamkit/hooks
for n in $(ls hook-log.jsonl.*.gz 2>/dev/null | sed 's/.*\.\([0-9]*\)\.gz/\1/' | sort -n); do
  gzip -dc "hook-log.jsonl.$n.gz"
done; cat hook-log.jsonl
```

`tools/ledger/injection-precision.mjs` reads the segments that way since J69-8. The event log
(`BANTAMKIT_EVENT_LOG`) appends through `LogSegment` but keeps its own documented two-file `.1`
rotation (`docs/eventlog.md`).

## Retention

Once a day, a detached and silent child does five things, in this order:

1. **Ledgers.** Deletes `~/.bantamkit/hooks/ledger-*.json` (per-session read ledgers) whose mtime
   is MORE than 7 days old. Nothing archives them: past their TTL they are not needed.
2. **Logs.** Folds every LIVE hook-log line older than 30 days into one
   `{"ts": "<day>T00:00:00.000Z", "event": "Folded", "counts": {...}}` row per day, counting each
   `event` (or `event/tool`). Folds each usage ledger's lines older than 30 days through its own
   reducer, at the cutoff, so the weights it keeps are unchanged. Rotated `.N.gz` segments are
   never rewritten. The event log is not folded.
3. **Idle logs.** A log whose live file was last written more than 30 days ago is gzipped into its
   next segment.
4. **Finished jobs.** Under the session's working directory (no walk-up), two kinds. A workflow
   job, `.workflow/jobs/<id>.json`, that is closed and more than 7 days old goes to
   `.workflow/archive/<id>.json.gz`: the job file only, its briefs stay. A job over 4 MB stays where
   it is. A Shiftwork job in `.shiftwork/` whose units are ALL `done` or `dropped`, and whose newest
   file is more than 7 days old, is bundled into `.shiftwork/archive/<job>.json.gz`. That bundle
   holds the checkpoint, its `.log.jsonl`, and every regular file under `briefs-<job>/` and
   `notes-<job>/`. A `briefs-<job>` or `notes-<job>` that is a link to another directory is not
   followed (J69-8).
5. **Cold indexes.** Archived jobs are indexed for `workflow_status(search)`; every cold index is
   compacted, dropping names whose archive file is gone.

**Touch logs (#200).** Step 2 also folds each `touch/<repo-id>.jsonl` once its live file holds a
line older than 30 days that is not already a `folded` row: every `read`/`edit`/`write` line
becomes one `{"op":"folded","path","ts","n"}` row per path keeping its last `ts` and its count,
and old `use` lines are dropped. A second pass is a no-op. Step 3 rotates an idle touch log like
any other. The touch log is never rotated on append, but since T200-10 it is FOLDED on append:
an append that leaves the live file over `TOUCH_LOG_CAP_BYTES = 1,000,000` folds its older half
the same way, under the same lock and only while it is actually held, ageing folded rows out
oldest `ts` first until the file is at or under `TOUCH_LOG_FOLD_TARGET_BYTES = 750,000`
(T200-11; `docs/touch.md`, *Errors*), so with Retention off the live size stays under the cap
rather than 30 days of activity. Measured at 0d33d03 on a synthetic log (Node hook, 15 cold runs,
`.shiftwork/notes-job70/T200-9.md`): a `UserPromptSubmit` after a tool call costs 60 ms p50 on an
empty log, 101 ms at 20,000 lines (1.9 MB) and 146 ms at 60,000 (5.6 MB), because the graph's
weak half re-reads the whole log; this repository's real eval corpus held about 1,300 rows.
Since T200-10 that cost is not paid while the context is inert (`W_CONTEXT = 0`, via off): the
same bench measures 57.7 / 57.8 ms p50 against 101.5 / 103.2 ms before
(`.shiftwork/notes-job70/T200-10.md`).

**Facts are never archived by age.** Compaction (budget- and usage-based) is still the only thing
that moves a fact to `archive/`.

### Verify, then delete

A job's files are deleted only after all of this holds, in order; any failure deletes nothing
and lists the job under `refused` in `retention.json`:

1. The archive is written temp-then-rename and flushed to the disk (`fsync` of the file, and of
   its directory on POSIX; J69-8).
2. It is read back, decompressed, and its SHA-256 matches what was bundled.
3. Every original is read again and still has the bytes that were bundled (a live session may
   have written one since), and the checkpoint is still closed.

The checkpoint is deleted last, and only when every other file of the job is gone. A run that was killed
in between, or could not delete a file, is finished by a later one: it finds the checkpoint, and an
archive that holds all that is left of the job with the same bytes.

An open job, a checkpoint that does not parse (a BOM, a `NaN`, broken JSON), an empty plan, and
an existing archive of the same name that lacks a file of the job, or has other content for it, are never
touched. A job whose files are
larger than 16 MB together stays too, under `refused`.

### What it will do to a repository

Measured by J69-6 on a COPY of this repository's `.shiftwork/` (2026-10-16): 25 closed jobs
archived, `.shiftwork` 11 MB → 8.9 MB, 0 deleted outside them, 0 refused. A path such as
`.shiftwork/notes-job64/J64-2.md` that a memory or a commit message cites is then inside
`.shiftwork/archive/job64.json.gz`, not at its path. To find it, use `workflow_status(search=…)`,
or read the bundle, which is JSON of `{relative path: text | {"base64": bytes}}`:

```sh
python3 -c "import gzip,json,sys; b=json.loads(gzip.decompress(open(sys.argv[1],'rb').read())); print(b[sys.argv[2]])" \
  .shiftwork/archive/job64.json.gz .shiftwork/notes-job64/J64-2.md
```

To put a whole job back, write each key of the bundle to its path (a `{"base64": …}` value is
binary). Retention never re-archives a job whose archive already holds the same bytes.

### When it runs

- **Trigger.** The `SessionStart` hook calls it; the MCP server calls it at start too, but stands
  down when the hook log was written within the last 24 h (a hook is installed and will do it).
- **Once a day.** `~/.bantamkit/retention.json` holds `{"ran_at": "<ISO>"}`, then
  `{"ran_at", "report": {archived, compacted, deleted, folded, refused, rotated}}` or
  `{"ran_at", "error": "<class>"}`. It is due again 24 h after `ran_at`. The claim is taken under
  the lock before the run, so two sessions starting together run it once; a run that fails is
  retried the next day.
- **Which home.** The child is started as `python -m bantamkit.storage.retention <cwd> <home>` or
  `node dist/storage/retention-child.js <cwd> <home>` (`tools/storage/retention-child.mjs` is the
  checkout's entry to the same file). It acts on the home named on its command line, never one it
  derives, and does nothing without both arguments. (J69-6's first draft derived it; a test that
  passed a scratch home ran it on a real one.)
- **No home, no run.** Without `~/.bantamkit` it does nothing.

### Turning it off

`BANTAMKIT_RETENTION=off` (also `0`, `false`, `no`, any case) makes the spawn, the child and the
run no-ops on both runtimes; `bantamkit_status` then prints `retention: off; …`. Set it where the
process that would start it gets its environment: the `env` block of `~/.claude/settings.json`
covers the hooks, and the MCP entry's `env` covers the server.

```json
{ "env": { "BANTAMKIT_RETENTION": "off" } }
```

The test runners on both sides and the conformance harness set it suite-wide; a retention test
turns it back on only for its own scratch home.

**AMENDED 2026-10-27 (job73 A4, #205 Amendment A3): the same child runs the daily skill audit, on
its own switch.** `BANTAMKIT_SKILL_AUDIT=off` (same spellings) stops the audit; it is on by
default. The spawn and the child now stand down only when BOTH switches are off. Inside the child
the sweep runs only when `BANTAMKIT_RETENTION` is not off, then the audit runs, under the same
claimed day, only when `BANTAMKIT_SKILL_AUDIT` is not off. With retention off and the audit on,
the child writes `retention.json`'s claim (`{"ran_at": …}`, no `report`) and
`~/.bantamkit/skill-audit.json`, and deletes, moves or rewrites nothing else: the `skill-host`
conformance suite snapshots every path and mtime of a retention trap around that run and pins it.
So with retention off `bantamkit_status` can read `retention: off; last ran <iso>`: the stamp is
the day's claim, not a sweep. The test runners and the harness pin `BANTAMKIT_SKILL_AUDIT=off`
suite-wide, beside `BANTAMKIT_RETENTION=off`.

**The switch silences the SessionStart line too (job73 A6, orchestrator ruling).** With
`BANTAMKIT_SKILL_AUDIT=off` the SessionStart skill-audit line is never shown, even when an
older `skill-audit.json` written before opting out still holds findings nobody has seen, and
`surfaced` is not written; turning the switch back on shows them once. The person's command (the
`skill_audit` MCP prompt) is not gated: it gathers and audits on request either way. Pinned per
side by the `skill-host` suite's `line FULL, audit off` and the `hooks` suite's
`skill-audit-line` scenario.

**AMENDED 2026-10-28 (job73 C9/C14, #206): the same child then runs the experience miner.** After
the audit, under the same claimed day and the same switch (`BANTAMKIT_SKILL_AUDIT`; plan Q2), the
child runs `skillmine.daily`: it mines, writes the proposals, and then runs the installer's steps
(`docs/skills.md`, *The daily run*). With retention off and the audit on, the J69-6 list of what
the child may change grows to: `retention.json`'s claim, `skill-audit.json`,
`skill-miner-cache.json`, `skill-proposals.json`, `skills-state.json`, `skill-drafts.jsonl`, and
paths under `~/.bantamkit/skills`, `~/.bantamkit/skill-backups` and `<project>/.bantamkit/skills`
— plus the native link under `~/.claude/skills` or `<project>/.claude/skills` when a skill is
promoted. Nothing else is deleted, moved or rewritten. The `skill-miner` suite's J69-6 case runs
a full day (mine, draft, install, probation removal) over a retention trap and pins that list;
the `skill-host` suite's `child` case pins the four files a run with nothing to install writes.
In 0.37.0 `BANTAMKIT_SKILL_AUTO` is off by default, so a default child mines and surfaces but
neither drafts, installs, edits nor promotes a skill (job73 C15: promotion follows the switch too). The test runners and the harness pin
`BANTAMKIT_SKILL_AUTO=off` and unset `BANTAMKIT_LLM_URL`/`BANTAMKIT_LLM_MODEL` suite-wide.

## Numbers, and where they come from

The bar was declared before any number existed (spec, *Bar*). The numbers of this section were
measured on the index of the release named beside them, before version 6.

| Bar | Measured | Where |
|---|---|---|
| hook recall p50, 180 facts, ≤ 5 ms | Python 0.85 ms, Node 0.74 ms | J69-3 note, `d2a14d0` |
| hook recall p50, 5,000 facts, ≤ 15 ms | Python 13.22 ms, Node 12.45 ms (re-run in J69-8: see below) | J69-3 note, `d2a14d0` |
| full build, 5,000 facts, ≤ 1 s | Python 755.5 ms, Node 458.3 ms | J69-3 note, `d2a14d0` |
| Retention deletes zero unverified files | 0 on the trap fixture, both runtimes | `storage-retention`, J69-6 note, `f178c66` |

End to end (`UserPromptSubmit`, cold spawn, 5,000 facts in each of two stores), wall p50 before →
after: Node 162.0 → 58.8 ms, Python 1256.1 → 410.5 ms (J69-3 note, `d2a14d0`).

Re-run by J69-8 on 2026-10-16 (tree `f780012` plus J69-8's retention fixes, which do not touch
the recall path), this Mac, load average about 2, three runs of `bench_recall` each:

| | Python | Node | bar |
|---|---|---|---|
| hook recall p50, 180 facts | 0.83 / 0.84 / 0.84 ms | 0.73 / 0.70 / 0.69 ms | ≤ 5 ms |
| hook recall p50, 5,000 facts | 12.48 / 12.35 / 12.61 ms | 11.80 / 11.47 / 11.51 ms | ≤ 15 ms |
| same, reading the files (the old path) | 227 / 235 / 230 ms | 102 / 103 / 102 ms | — |
| full build, 5,000 facts (`bench_hotindex`, median of 5) | 723.0 ms | 430.9 ms | ≤ 1,000 ms |

The 5,000-fact margin is about 2.4 ms (Python) and 3.2 ms (Node): thin, but every run held it.
Most of the cost then was parsing the head's `docs` (1.84 MB at 5,000 facts), which recall needs
only for its `k` hits; since version 6 the documents are in parts that a recall does not parse.

```sh
TMPDIR=$(mktemp -d) .venv/bin/python tools/eval/storage/bench_recall.py
TMPDIR=$(mktemp -d) node tools/eval/storage/bench_recall.mjs
TMPDIR=$(mktemp -d) .venv/bin/python tools/eval/storage/bench_hotindex.py --runs 5
TMPDIR=$(mktemp -d) node tools/eval/storage/bench_hotindex.mjs --runs 5
```

## Windows

Not measured: there is no Windows machine in this project's loop, and GitHub Actions stays off.
What was checked statically (J69-8) is listed here so the manual run knows what to look at:

- **The lock** is `open(O_CREAT | O_EXCL)` on `<path>.lock` (`os.open` / `fs.openSync(..., 'wx')`),
  which Windows supports, with a stale-lock break after 10 s and a 2 s wait after which the body
  runs unlocked (an append) or is skipped (a rewrite). A delete-pending lock file answers access
  denied on Windows; it is still there, so the fail-fast rule above keeps waiting for it.
- **A rewrite** (#208) takes a hard link (`os.link` / `fs.linkSync`, NTFS supports it) and then
  renames over the live file; a Python appender holding the file open makes that rename fail on
  Windows, so the rewrite is skipped and retried, and nothing is lost.
- **Renames** are `os.replace` / `fs.renameSync` onto an existing file. Windows refuses that while
  another process holds the target open without `FILE_SHARE_DELETE`, so a reader holding a HEAD
  open at the instant of a write would make that write fail. A failed write-through is already
  handled (the in-memory copy is dropped and the next reader patches), and a failed archive
  write is refused with nothing deleted.
- **Gzip** is the stdlib on both sides (`gzip` / `node:zlib`), compared after decompression.
- **Directory fsync** is skipped on Windows (it cannot open a directory); the file is fsynced.
- **The detached child** uses `DETACHED_PROCESS | CREATE_NEW_PROCESS_GROUP` (Python) and
  `detached: true, stdio: 'ignore'` (Node).

**The manual step** (the plan's Task 8): on Windows, run `.venv\Scripts\python -m pytest
tests/python/test_storage_retention.py tests/python/test_storage_log.py -q`, `cd
runtime-ts && npm test`, and `node tools/conformance/run.mjs --suite storage-retention --suite
storage-log`, then 20 parallel appenders on one `LogSegment` (each appending 500 lines) and check
that the file holds 10,000 parseable lines.

## The SQLite trigger (S5)

`HotIndex` and `ColdIndex` are interfaces with a file backend. They switch to SQLite + FTS5 only
when both hold: `engines.node >= 24` in `runtime-ts/package.json`, and `node:sqlite` documented as
stable in Node's own docs. Consumers (#199's ranker, #200's touch graph) do not change when it
switches.
