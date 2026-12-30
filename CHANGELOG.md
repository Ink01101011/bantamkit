# Changelog

All notable changes to bantamkit are recorded here. The format follows
[Keep a Changelog 1.1.0](https://keepachangelog.com/en/1.1.0/), and the project follows
[Semantic Versioning](https://semver.org/). Releases before 1.0.0 are described in their
[GitHub release notes](https://github.com/Ink01101011/bantamkit/releases); this file starts with
1.0.0.

## [1.1.0] - 2026-12-30

### Added

- One new npm dependency, [Octopick](https://github.com/Ink01101011/octopick), pinned exactly at
  1.0.0. It has no dependencies of its own. No new Python dependency: the Python package holds the
  code compiled from its TypeScript.

### Changed

- `ex-workflow`, the engine of the `workflow_*` tools, is pinned at 1.5.3 (was 1.5.1). It no longer lets
  an approval move an item past an open blocker, nor an edit or an id of the wrong type finish an item
  without evidence. These tools have no approval gates and refuse such edits and ids themselves, so their
  answers and job files are the same as before, and a job of 1.0.0 goes on in 1.1.0 and back.
- `crabpot-runtime`, which the Python package needs, is pinned at 1.1.0 (was 1.0.0). It loads less at
  start and takes calls from several threads at once in the compiled build.
- Recall scores only the facts that can match the query, so it costs less on a large store. The
  replies, their order and their scores are those of a walk over every fact. A recall over 1,000 facts
  takes 33% less time on Node and 12% less in Python, one with a rare word 70% and 82% less. A word that
  no fact holds takes longer: 1.6 ms became 2.5 over 10,000 facts on Node. (#396)
- The index that recall reads has a new format, and a save writes only the parts of it that
  changed. The first recall after the update builds it once. The index files of 1.0.0 are not read,
  changed or removed, so a 1.0.0 on the same home keeps working; the fact files stay the only
  truth. Saving a fact takes 58% less time with 97 facts and 67% less with 1,000 or 10,000, on Node; in
  Python 60%, 69% and 67% less. A recall in a new process reads 90% fewer bytes of the index. (#400, #390, #392)
- The `index facts` line of `bantamkit_status` gives the size of the new index files, so its number of
  bytes is smaller than in 1.0.0 for the same facts. (#400)
- The hooks rewrite less of the ledger of a long session: above 128 reads it is kept in 16 files, and
  a read rewrites one of them. In a session of 10,000 reads the update takes 1.1 ms instead of 9.5 on
  Node and 3.7 ms instead of 47.8 in Python. (#389)
- Joining the touch graph of a session of 10,000 entries takes 52% less time on Node and 97% less in
  Python. (#393)
- A running server keeps what it has read of the usage log and parses only new lines; a log that was
  cut, replaced or edited is read whole. (#404)
- `merge` and `candidates --apply` bring the index up to date once for the whole batch, not once for
  each fact: a merge of three facts takes 68% less time or better. (#395)
- For code that imports the Python module `bantamkit.storage.hotindex`: `cols()` and `segments()` go
  by row, in no order, and a row named `""` is free; a segment is `(row, count, code)`; `docs()` goes
  by name; `encode`, `decode`, `head_text`, `HEAD_KEYS` and `head_print()` speak the new format; `SEG`
  is 3, `TAIL_KEYS` is empty, and `shard_path` takes no family but `"postings"`. (#400)
- `runtime-py/` is no longer tracked in Git: it is built from the TypeScript sources. Installing
  the Python package straight from Git (`#subdirectory=runtime-py`) works up to `v1.0.0` only.
  Installing from PyPI is unchanged.

### Fixed

- Hooks that run at the same time no longer lose each other's records. A hook that cannot get the lock
  writes its change to a file of its own, and the next hook adds it to the ledger. What stays possible:
  [hooks](docs/hooks.md#how-the-session-ledger-is-written). (#389)
- Shortening `~/.claude/tool-metrics/events.jsonl` no longer loses events that other hooks write
  meanwhile.
- The npm package's model client no longer loses about one request in a hundred to `connection lost`
  behind an HTTPS proxy on Node 22.24, 24.24 and 26.15. These versions take the first bytes of a new
  tunnel for a leftover of an old one ([nodejs/node#68144](https://github.com/nodejs/node/issues/68144)).
  A kept connection that they end before the request is sent is now replaced by a new one.

### Security

#### Update and install

- `--update` takes only a version from the package index. Any other text is refused before an installer
  runs.
- In Python, `--update` and the hook's check for a new version take wheels only, so pip builds nothing
  to answer them. An index with no wheel of bantamkit gets "no matching distribution".
- After an installer that failed, `--update` reads the install back. It says that nothing was changed
  only if that is so, and otherwise that the update was stopped half way and how to repair it.
- The words of npm, pip and the index are shown without control characters, and cut when they are long.
- The hooks of an npm install no longer look for the version writer of a checkout.
- An update record that is no regular file, or is larger than 1 MB, counts as unreadable and is not
  waited for.
- The update command that is shown quotes a path with `$`, a backquote or a quote in it, so a shell
  takes it as it is.
- Undoing a skill, or removing one, refuses a folder that is not the skill's own.
- A `SKILL.md` of more than 64 MB, and a transcript of more than 512 MB, counts as unreadable and is not
  read into memory.
- An answer of a model with a number of more than 4,300 digits is refused with the same words on both
  runtimes.

#### Reading documents

These are for programs that read documents with `extract()` and for the eval harness; no MCP tool opens
documents.

- PDF: the pages of one file give at most 33,554,432 characters of text, and one code of a font stands
  for at most 256. What is left out is counted, as with the other limits.
- PDF: a compressed stream of very many short rows, or of one very long row, no longer takes most of a
  minute in Python or gigabytes of memory on Node.
- An XML part with very many namespace declarations no longer takes time that grows with their square on
  Node.
- PDF: very many comments, escapes or parentheses in a row no longer make Node refuse a file that Python
  reads, and a name written in very many escapes no longer takes over a gigabyte in Python.
- Names and format codes that a file brings are printed on one line and cut after 1,024 characters (128
  for the names in a PDF) in refusals, manifests and pages, so they can no longer pass for lines of
  bantamkit. A mark that turns the direction of text is printed as a space. The name of the document
  itself is printed on one line, too.
- A manifest gives at most 67,108,864 characters to the rows it shows and 16,777,216 to what is left out,
  and counts the lines past that. Many sheets that name one part could make it gigabytes long.
- A UTF-16 part of a `.docx` or `.xlsx` that declares another encoding is read in Python as on Node; an
  error of a Python library came out before.
- The parts of one `.docx` or `.xlsx` are unpacked up to 268,435,456 bytes together, where a packed
  byte counts for three; the sheets past that are counted as not read.
- A `.doc` or `.rtf` whose path starts with a dash is no longer taken for an option of `textutil`.

#### Workflow tools

The workflow tools, both packages ([what is deleted](docs/workflow.md#what-is-deleted-and-when)):

- A path is deleted only when it was made after the job named it, or, if it was there already, after its unit
  first started. An older one stays, and `kept` says so. On a Linux disk that gives no birth time, what was
  missing when the job named it goes as before.
- What git ignores in a folder counts as the unit's own only in a worktree that was made after the job named it.
- No path that is, holds or lies in a `.bantamkit` folder is deleted, but for a worktree whose facts git holds.
- `paths` of `op: cleanup` works without a record of this machine only when the job's `workspace_root` is
  one that a new job could have. Where other jobs signed on, only this machine's records of them count.
- `update` no longer drops or renames the kind of `evidence` of a unit that has run.
- A second job file with the id of another job no longer uses that job's rights to delete.
- A worktree stays when a changed file in it is marked `assume-unchanged` or `skip-worktree`, and a
  `check` does not take such a tree as committed. `branch` takes the name of a branch only, and the branch
  that the worktree has checked out does not count as the place where it was merged.
- What lies under the name of a job's lock is read up to 512 bytes, and only when it is a file. Anything
  else is named in the answer at once.
- `workflow_draft {"from"}` does not read a file over 64 MB. A checkpoint or a job file with half a
  surrogate pair is refused before anything is written.

#### Memory

- In Python, calls that one client sends without waiting for the answers are carried out in the order they
  came when they use the same store. A save could land after a later save of the same name, so an
  acknowledged text was lost. Node did this already; reads still run side by side.
- The server stops taking requests while a client leaves more than 64 MB of answers unread, and goes on
  when it reads. Its memory grew without a limit before. If that client closes its side and never reads,
  the server ends after ten seconds, and calls that it had not started are not carried out.
- `restore` refuses a name that a live fact in another file holds already, and names that file. It made a
  second fact of that name before.
- A fact that another process archives while the store is read is left out; `memory_dream`, `memory_compact`
  and the other tools failed with "No such file or directory" before.
- A save never replaces a file under `facts/` that holds another fact; it is refused and says which file.
- `memory` commands that archive a fact move the file it was read from, and a merge that cannot archive
  every original writes nothing.
- A fact file or a skill of more than 4 MB is skipped without being read, so one such file no longer stops
  recall.
- `workflow_status` with `search` indexes a bounded amount of new archives in one call and names the rest in
  `notSearched`; [how to go on](docs/storage.md#the-cold-tier).
- A finished job whose files are larger than 16 MB together stays where it is; `retention.json` names it.
- A clock that was set back no longer delays when hand-edited facts are seen.
- A save that wrote the fact but not `index.md` answers `saved`, and says why the index was not written. It answered
  with the bare error before, as if nothing had been saved. The next save writes the index.
- A save that had to write without the store's lock says so.
- New log files are readable by their owner alone; an existing file keeps its mode.
- A pipe or a device under the name of a saved-queries or usage file no longer makes a command wait.
- `dream` names a fact whose file name does not match, and goes on with the others.

#### Search and touch

- A fact, a document or a path with a very long run of the same characters no longer holds up recall,
  the prompt hook or the build of the index: the time to read a text now grows with its length alone.
- A recall with thousands of different words, and an update of the index after facts with very many
  words changed, take time by the size of the store and no longer by the words times that size.
- What counts as a letter in a recall, and how it is folded, is now Unicode 15.0 on every Node and every
  supported Python, so the two agree in the index they share. On Node about 9,800 characters newer than
  Unicode 15.0 are therefore split otherwise than in 1.0.0; ordinary text is not.
- `memory_recall` with a `file` stays quick in a repository with thousands of files of the same name, and
  when a fact names thousands of paths.
- On Node, an archive with more than about 120,000 facts that share a word, and a document checked
  against a schema with as many faults or keys, get their answer and not a `RangeError`.

#### Hooks and their installer

- `--install-hooks` and `--remove-hooks` take an entry without our mark for ours only if it runs our
  program. Before, a hook of yours with `bantamkit` in its path and `--hook` at its end was removed.
- The installer keeps what the host writes into its file meanwhile. It looks at the file just before and
  just after its own write, tries three times, then says that the file was changed by another program.
- The hooks no longer write `dream-state.json` through a symbolic link.
- A very long file path in a tool call no longer makes a hook run out of memory or time.
- A NUL in the memory folder that a project's `.mcp.json` names no longer stops every Python hook.
- A prompt, a tool's input or a unit title of lists nested a thousand deep no longer ends a Python hook with
  an error.
- A project folder whose name starts with `-` is never read as an option of Node.
- A pipe in place of a transcript or of the event log no longer holds up a hook or the status line.
- Size limits: 16 MB for a host's settings file and 1 MB for a project's `.mcp.json`; recall reads the
  first 1,048,576 characters of a prompt.

#### Several processes at once

- A server, command or hook that stood still while it was writing, in a sleeping computer for example, no longer undoes
  what another one has saved meanwhile: facts, likely-prompt queries, the session ledger and the usage log. It sees
  that its lock is another's by now and begins again. Beside a running 1.0.0 this holds only in part
  (`docs/storage.md`, *Who holds a lock*).
- A lock file dated in the future, left from before the clock was set back, no longer makes each save wait two seconds.
- `memory_queries` says, as `memory_save` does, when it wrote without the lock because another process kept it.
- A log whose rotation was killed half way no longer keeps its rows twice, in the live file and in the packed one: the
  next rotation or fold takes them out of the live file.
- The archiving of a finished Shiftwork job goes on where it was killed. Its checkpoint is deleted last; before, the
  briefs and notes that were left stayed for ever.
- Several servers that save the same fact while a killed server's lock lies there wait for it once, not at each new try,
  and none of them is refused for it.
- A save, `archive`, `restore` or `compact` that could not write `index.md` because others kept taking its lock says what
  it has saved or moved, and so do `memory_compact` and `memory_dream` when the disk refuses
  `index.md`. A save over the budget that could not be taken back says that the fact stands.
- "The sidecar could not be saved" names the reason.
- Taking over an old lock deletes only bantamkit's own temp files, no other `.tmp` file in the folder.
- A server killed while it took a job's lock no longer blocks that job for 30 seconds.

#### MCP server

- Python: checking an answer against a schema no longer opens an address or a file that the schema names. Only
  references into the schema itself are followed, as on Node.
- A check that takes more than 1.6 million steps, and a work plan that holds tasks back 2.5 million times, are refused with one
  sentence instead of keeping the server busy. The steps are counted as they are taken, the same on both packages.
- Node: a schema keyword such as `toString` or `constructor` is an unknown keyword, and no longer an error.
- Python: a slow pattern in one call no longer costs another call its answer, and the process that searches
  patterns ends with its server.
- A `config.yaml` beside a memory store is read up to 1,048,576 bytes. A larger one is refused with its size.
- Python: the server's log on stderr no longer holds text from a call's arguments.

### Removed

- The five `shiftwork_*` tools, both packages. A call by an old name now gets the unknown-tool answer.
  - `shiftwork_draft`: call `workflow_draft`.
  - `shiftwork_plan`: call `workflow_plan`.
  - `shiftwork_clock_in`: call `workflow_next`.
  - `shiftwork_clock_out`: call `workflow_complete`.
  - `shiftwork_status`: call `workflow_status`.
- An old checkpoint still converts: `workflow_draft {"from": "<file>"}` (add `"write": true` to write
  the job).

## [1.0.0] - 2026-12-27

Short version, with how to update: [release notes](docs/release-notes-1.0.0.md). Compared with 0.40.0;
what 0.40.2 already brought is marked. 1.0.0 has not been tested on Windows; if something fails there, an issue or a pull request is welcome.

### Breaking: Shiftwork became the workflow tools (both packages)

The job tools now run on [ex-workflow](https://github.com/Ink01101011/ex-workflow)'s `drive`
methodology: one state file per job, `.workflow/jobs/<id>.json`, and six tools. Guide:
[docs/workflow.md](docs/workflow.md).

| 0.40 | 1.0.0 |
|---|---|
| `shiftwork_draft` | `workflow_draft`; `from` converts an open checkpoint and only reads it |
| `shiftwork_plan` | `workflow_plan` |
| `shiftwork_clock_in` | `workflow_next` |
| `shiftwork_clock_out` | `workflow_complete` |
| `shiftwork_status` | `workflow_status` |
| edits of the checkpoint by hand | `workflow_change` |

The old names answer for one minor version: in 1.0.x each takes any arguments, writes nothing and
answers `{"result": "error"}` with the new name; 1.1.0 removes them. Convert each open checkpoint
once: `workflow_draft {"from": "<checkpoint>", "write": true}`, then read `notes`.

Nine things went:

1. the cursor (`plan.cursor`): what may start follows from dependencies, claimed paths and slots;
2. accounting that is `null`: a run without figures says `basis: "unknown"` and is charged the
   unit's estimate;
3. setting any status directly: a status follows from a verdict or an op;
4. repair and review hints in the brief;
5. shell probes that answered open questions;
6. experiments and investigations inside an ordinary job (`job.kind`);
7. the side log `<checkpoint>.log.jsonl`;
8. the `uncommitted` marker;
9. the outer driver `tools/shiftwork/driver.py` (and `tools/shiftwork/`).

A brief carries the number of its run. The agent gives it back, `workflow_complete` takes it as `run`,
and a late report of an earlier run is refused; without a number nothing is assumed. A brief also says
who handed over each earlier result, by role or by the name of the person who answered. A `.workflow`
that is a link out of the project is read, not written.

Also new: a job deletes the temporary folders, builds and merged worktrees its units declared, after
checking each one ([what is deleted](docs/workflow.md#what-is-deleted-and-when)). It deletes only paths
that a call on this machine declared, recorded in `~/.bantamkit/workflow/`; the job file alone never decides. The npm library no
longer exports `clockIn`, `clockOut`, `status`, `timestamp`, `HISTORY_RING_SIZE`, `SCHEMA_NAME`,
`TERMINAL_UNIT_STATUS` or `ClockOptions`. The entries below that name `shiftwork_*` tools describe
changes made before they were replaced.

### Added

- **The agent library on npm**: `Agent`, the model client, `TokenBudget`, `LoopGuard`,
  `structured`, the critique gates, `FileAccessGraph`, `Memory.setup` and `Memory.batch`, the
  document manifest helpers, the eval suite (`runSuite`, `evalMain`) and the critic replay
  (`criticMain`). It comes from the same source as the Python library.
- **npm reads PDF files**, `.doc` and `.rtf` (through `/usr/bin/textutil`, where the computer has
  it), bzip2 and LZMA members of zip files, and mail in the East Asian character sets and UTF-7.
- **`pip install bantamkit` gives the `bantamkit-memory` command** (#316), under the name the npm
  package already uses. `python -m bantamkit.memory` still works (entries 150-154).
- **Python: a line at session start when the install is behind PyPI.** It asks through pip in the
  background, at most once a day while it gets an answer. `BANTAMKIT_UPDATE_CHECK=off` turns the
  line and the question off, on npm too.
- **The model client has limits you can set** for one answer's size and headers and for one
  request's time: `max_answer_bytes`, `max_header_bytes`, `deadline` (npm: `maxAnswerBytes`,
  `maxHeaderBytes`, `deadlineMs`).
- **The npm model client follows `HTTP_PROXY`, `HTTPS_PROXY`, `ALL_PROXY` and `NO_PROXY`**, as the
  Python client does.

### Changed

Speed:

- **Python hooks take about a third of the time.** Against 0.40.2 on an Apple silicon Mac:
  `SessionStart` 318 → 111 ms, `UserPromptSubmit` 339 → 132, `PostToolUse` 312 → 99, `Stop` 336 → 120.
- **`import bantamkit` loads a public name when it is first used** (97 → 19 ms). It no longer imports
  `httpx`, `jsonschema` or `yaml`; code that relied on that imports them itself.
- **The workflow engine is loaded by the first workflow call**, not when the server starts. A broken
  install of it shows there.
- The status line reads the event log from its end: 0.4 ms in Python, 0.05 ms in Node (0.40.2: 2.1 and 0.8).
- The skill miner compares a piece only with the groups that can match it: twice as fast in Node.

Memory and stores:

- **A store that belongs to a project writes only inside that project** (since 0.40.2). If its folder is a link
  that leads out, it is still read, every write is refused, and the message names the folder and
  what to do ([links in a store](docs/memory.md#links-in-a-store)). An archived fact never replaces
  another: the second copy is `<name>.2.md`, and a recall of archived facts answers the latest copy.
- **`index.md` keeps what you made of it.** Each write puts a new file in its place with the old
  permissions: a link stays a link, and a second name of the file (a hard link) keeps the old text. An
  `index.md` that leads out of the store makes the store read only, except in your home folder.
- **An `extra_stores` folder outside the project is read only when your own
  `~/.bantamkit/config.yaml` lists the same path.** `bantamkit_status` names the ones held back.
- **A project's `.mcp.json` sets the hooks' store only inside the session's folder, and the index
  budget only for that project** (1000 bytes at least).
- **A fact is a regular file with a size limit**: 32,768 characters of frontmatter, 64 levels of
  nesting, 1,048,576 characters in all. A longer one is named and skipped, and `memory_save`
  refuses it.

Jobs, skills and hooks:

- **The skill miner counts the job units that ended on this machine** through `workflow_complete`.
  Units that ended elsewhere, or were recorded as shift work, are not counted.
- **`BANTAMKIT_SKILL_AUTO=on` installs and edits from your own sessions only.** A proposal that
  comes from job units waits for you, and so does the promotion of a project skill whose text
  differs from what bantamkit wrote.
- **Skills are written, moved and removed only inside their project.**

What the software reads, runs and writes:

- **git starts no program that a folder's own configuration names** (since 0.40.2), wherever bantamkit calls it. A
  repository that sets such things gets a few other answers, for example about filtered files and
  submodules.
- **The processes bantamkit starts, and the hook and server entries it records, load Python modules
  from the install** (since 0.40.2), not from the folder you are in. The Python package records
  `<python> -E -P -m bantamkit.mcpserver`; where that Python finds bantamkit through `PYTHONPATH`
  only, the command has no `-E` and the report says so. `--install` replaces its own older entry.
- **Values from files are printed as data.** A name, a title, a path, a skill's words or an error
  is one line in every hook, command, tool answer and prompt; in a fact's body a line that starts
  with `[bantamkit` is shown with `> ` before it. The files do not change.
- **Reading one document has limits** on unpacked size, elements, parts, pages' content and nesting.
  At a limit you get what was read and a note that names the limit, or one refusal.
- **New index, archive, state, miner and host-backup files are readable by you only** (`0600`).
  Existing files keep their mode.
- **`BANTAMKIT_EVENT_LOG=on` writes only a file of the store.** When `events/mcp.jsonl` or `events`
  is a link, or the file has a second name (a hard link), nothing is written and `bantamkit_status`
  says so; name the path itself to log elsewhere.
- **Only regular files are read where a project names one.** A pipe, a socket or a device under the
  name of `.mcp.json`, a fact, a skill, a settings file, a checkpoint, a transcript or a file of
  `.git` is treated as a file that cannot be read; nothing waits for it.
- **On Windows a file that another process has open is replaced a moment later**: the rename is tried
  again for about a second before its error is given.
- **Finished jobs are archived only in their project.** When `.workflow/archive` or
  `.shiftwork/archive` is a link, the jobs stay where they are.
- **Eval task names must be relative** (no `..`, leading slash or drive) and differ in more than
  case; a `--rubric` ref or path may not begin with `-`. A tool result counts as a result, never as
  a call, in the grounded critic's evidence.
- **The model client never prints your API key, and errors do not quote a bad address.** A server's
  error text is printed on one line, with the key masked.

Behaviour of the servers, commands and files:

- **Every file and command output ends its lines with LF, on Windows too.** A file with CRLF is
  still read, and becomes LF at its next write.
- **Both servers answer the same way at the edges**: an undeclared prompt argument is refused
  (-32602), and a request read before the input closes is carried out and answered. On npm,
  protocol `2024-10-07` is answered with `2025-11-25`.
- **Letters, numbers and digits are those of Unicode 15.0** on both packages and every Python. A
  newer character is shown as an escape where an error or refusal quotes a name.
- **A few edge-case answers differ**, entry by entry: [Changed (Python)](#changed-python),
  [Changed (npm)](#changed-npm).
- **Most of the Python package is generated from the TypeScript the npm package runs** (#314, #315,
  #316). Installing needs no Rust and no Node. New dependencies: `crabpot-runtime==1.0.0` (Python),
  `ex-workflow` 1.5.1 (npm). PyPI has the sdist and one wheel, in pure Python.

Breaking for people who import the library:

- **Python: assigning a name on a module no longer changes what it does** (`hostinstall`,
  `mcpreport`, `repomap`, `docread`, `updatecheck`, `selfupdate` and others). Pass the argument or
  option the function takes.
- **Python: every module has an `__all__`, and many names moved or are gone.** `import bantamkit`
  also no longer loads every submodule. The table is in the
  [migration note](docs/python-1.0.0-migration.md).
- **Python: eval, rubric and profile YAML is read by the pack's own reader.** A form outside its
  subset is refused with its line; quote the value.
- **npm: `extractJson` answers plain JavaScript data and `loadTool` a `Tool`.**

### Removed

- The Shiftwork tools, as above. Python modules `bantamkit.shiftwork`, `bantamkit.jobbudget` and
  `bantamkit.experiment`.
- npm exports `clockIn`, `clockOut`, `status`, `timestamp`, `HISTORY_RING_SIZE`, `SCHEMA_NAME`,
  `TERMINAL_UNIT_STATUS` and `ClockOptions`.
- npm exports that stood in for Python: the `Py*` helpers, the JSON, path, JSON Schema and YAML
  functions. Tell errors apart by `.name`.
- Python private helpers of `bantamkit.hostinstall` and `bantamkit.mcpserver` (see the
  [migration note](docs/python-1.0.0-migration.md)).

### Fixed

- npm: `npx -y bantamkit-mcp@latest --install <host>` makes the kept install under `~/.bantamkit/mcp`
  with the npm of Node 20 and 22 too. It recorded a path inside npx's cache there, which `--update`
  does not reach; [how to move over](docs/release-notes-1.0.0.md#updating).
- A PDF's page streams are read as one, and what could not be read is said.
- A PDF without a page tree is read to 20,000 pages, and parts of a page tree below level 64 are
  counted in a note.
- A broken bzip2 member of a zip file is refused as damaged, on both packages.
- A rotated log segment is unpacked up to 16 MB; a longer one is skipped, and `bantamkit_status`
  counts it.
- npm: a number in a contract that ends in U+001C to U+001F, or has more than 4,300 digits, is refused, as on
  Python, and an index in a `$ref` is read as Python reads it.
- Zip-based documents: refusals are named correctly and are the same on both packages; long XML
  declarations are read.
- `dream` leaves a fact alone that changed after it was read, and never replaces an archived copy.
- A cancelled `skill_propose` writes and installs nothing. A skill update that fails keeps the old
  skill, and one that fails twice says where the backup is.
- Two installs at once, or one that is stopped half way, leave the host's configuration file whole.
- A negative or unreadable token usage never lowers what a budget has spent.
- `bantamkit-mcp --hook` and the flags that print and exit end quietly when the reader closes the
  pipe; a command started with a closed standard stream ends without a traceback.
- `bantamkit-memory` answers a file it cannot read with one sentence.
- `build_identity` works with a file name that is not UTF-8.

### Changed (Python)

The edge-case answers, entry by entry. Most of the Python package's core is generated from the same
TypeScript the npm package runs (`bantamkit/_generated/`, #314, #315, #316).
The old hand-written Python skipped JavaScript semantics in a few places, so on the inputs below
the PyPI package now gives a different answer than the 0.40 releases gave. In entries 1-79 the new
answer is the one the npm package gives: in most of them the answer the npm package already gave; in
entry 10 the npm package's answer changed as well (both runtimes now write one new sentence), and
entry 13 is a ruled difference where the npm package answers otherwise. Entries 95-108 land the
owner's rulings of 2026-12-10 on the update check, the MCP report and the host installer: each says
whether the new answer is the npm package's, a sentence both packages now write, or Python's answer
that the npm package moved to (*Changed (npm)*). Entry 109 is a Python bug fixed, and entry 110 is the
release driver's decision on the recursion limit (Python only). Entries 150-154 move the memory
CLI's name, and the sentences that name it, to the npm package's `bantamkit-memory`.
Entry 155 is one sentence both packages now raise for `install` arguments of the wrong type,
and entry 156 the restore command the two memory tools name (both packages).
Entries 157-159 are one fixed JSON depth, 512 levels, on both packages and every CPython,
and in entry 160 an API key no HTTP header can carry is refused without being
quoted (both packages). Entries 161-164 land J102-A's leftovers in the document reader and
the repo map: one refusal both packages raise (161), and the npm package's answer for a
member path, three CJK declarations and a NUL walk (162-164). Each "before" answer was
measured on the released 0.40.0 source and each "after" answer on this tree, with the same
input. 0.40.1 changed only the host install (`hostinstall`) and the version number from 0.40.0
and gives the same "before" answers, so below "0.40" names both releases. The 1.0.0 Python migration note,
[docs/python-1.0.0-migration.md](docs/python-1.0.0-migration.md), maps each entry to the
conformance case that pins it.

Unless an entry names an interpreter, it was measured on CPython 3.12.13 and Node v26.13.0.

1. **Numbers in log files are read the way JavaScript reads them.** `LogSegment.read()` (the
   append-only logs under `.bantamkit/`) parses each line's JSON numbers
   as doubles. For a line `{"f":1.0}`, `{"z":-0}`, `{"b":18446744073709551616}`, 0.40
   returned `{'f': 1.0}`, `{'z': 0}`, `{'b': 18446744073709551616}`. Now it returns `{'f': 1}`,
   `{'z': -0.0}` and `{'b': 1.8446744073709552e+19}`. Node: `1`, `-0`, `18446744073709552000`.
2. **Archived-search scores past 2^53 are rounded as doubles.** A cold-index query whose
   term-frequency sum passes 2^53 (two rows of `9007199254740993` for one name) returned
   `18014398509481986` in 0.40. Now it returns `1.8014398509481984e+16`, which is Node's
   `18014398509481984`. The cold-index row check still accepts an integer past 2^53, and that
   integer is now rounded the way JavaScript rounds it.
3. **Price-table JSON numbers are doubles.** `decode_price_json('9007199254740993')` returned
   `9007199254740993` and now returns `9007199254740992`. `decode_price_json('3000000.0')`
   returned `3000000.0` and now returns `3000000`. Node gives the same two answers.
4. **Work-plan refusals spell numbers as JavaScript does.** `workplan.plan()` (and the
   `work_plan` tool) refuses a `touches` entry that is not a path, and the refusal quotes the
   value. For `1e+21`, 0.40 wrote `node a touches 1000000000000000000000, which is not a plain
   relative path`; now it writes `node a touches 1e+21, …`. `1e-7` was written `1e-07` and is now
   `1e-7`. `12345678901234567890` was quoted exactly and is now `12345678901234567000`. Node
   gives each new spelling.
5. **Work-plan priorities past 2^53 tie.** Two nodes with priority `9007199254740992` and
   `9007199254740993` were ordered `["b", "a"]`, because the larger integer outranked the other.
   As doubles the two priorities are equal, so the nodes now keep insertion order, `["a", "b"]`,
   as on Node.
6. **A work-plan node with no `id` is refused, not a crash.** The library call
   `workplan.plan([{"depends_on": []}])` raised `KeyError: 'id'`. Now it returns
   `{"result": "error", "reason": "nodes[0].id must be a string"}`, as on Node. The `work_plan`
   MCP tool keeps its existing `KeyError` answer (unchanged, pinned by `--suite workplan`).
7. **A price-table path that is a directory, or empty, is a `PriceTableError`.**
   `load_price_table(<a directory>)` raised `IsADirectoryError` and now raises
   `PriceTableError: price table is not valid JSON: <path>`. `load_price_table('')` raised
   `IsADirectoryError: [Errno 21] Is a directory: '.'` and now raises
   `PriceTableError: price table not found: ` (with nothing after the colon). Node raises the same two errors.
8. **`format_micros` outside its contract.** The function takes a non-negative whole number of
   micro-dollars, which is all a price produces. Three other inputs now give Node's answer:
   `format_micros(-1)` returned `-1.999999` and now returns `0.0000-1`; `format_micros(0.5)` raised
   `ValueError: Unknown format code 'd' for object of type 'float'` and now raises `RangeError: The
   number 0.5 cannot be converted to a BigInt because it is not an integer` (a `ValueError`
   subclass); `format_micros(10**30)` returned `1000000000000000000000000.000000` and now returns
   `1000000000000000019884624.838656`, because the integer is read as a double first. None of the
   new answers is more meaningful than the old one. They are listed only because they changed.
9. **An empty rotated log segment counts as skipped.** A log whose `<log>.1.gz` is an empty file
   read with `skipped` 0 and now reads with `skipped` 1. The rows read are the same. Node also
   gives 1.
10. **An unreadable cold-index file has one sentence.** A cold-index manifest that is not JSON
    (`{x`) raised `ColdIndexError: cold index manifest unreadable: Expecting property name
    enclosed in double quotes: line 1 column 2 (char 1)`. Now it raises
    `cold index manifest unreadable: the file is not JSON`. A segment or a shard reads
    `cold index segment <id> unreadable: …` or `cold index shard <NN> unreadable: …`, with the same
    ending. Node's sentence changed to match, so both runtimes now write it.
11. **`BANTAMKIT_RETENTION` and `BANTAMKIT_SKILL_AUDIT` are trimmed as JavaScript trims.** The
    value `off` followed by U+001C was read as off and is now read as on. The value `off`
    followed by U+FEFF was read as on and is now read as off. Node gives both new answers. Plain
    spellings (`off`, ` OFF `, `0`, `false`, `no`) are unchanged.
12. **A dotless or dotted *i* in a relative date no longer crashes the dream pass.**
    `absolutise("Ship it tonıght.", …)` (U+0131) raised `KeyError: 'tonıght'` out of
    `memory_dream`. Now the term is reported unresolved and the body is left as written. The
    same holds for `TONİGHT` (U+0130) and `yeſterday` (U+017F). Node gives the same answer.
13. **A memory config that crashed the reader is now refused.** A `config.yaml` beside the
    project store that holds an impossible date (`k: 2001-02-30`) raised `ValueError: day is out
    of range for month`. One nested 1,000 levels deep raised `RecursionError`. Both now raise
    `MemoryValidationError: invalid memory config <path>: day is out of range for month` and
    `… the document is nested too deeply to read`. `docs/porting.md` (*Three crashes ruled*) lists
    five more documents that crashed the same way and are refused the same way. **Node differs here, and the difference is
    ruled.** Node's config reader does not read these documents the way PyYAML does: it returns
    `[]` for the date and refuses the nesting with
    `a nested sequence is outside this reader` (`docs/porting.md`, *Where the two runtimes
    deliberately differ*).
14. **Fact files: Unicode line separators are kept, and control characters are read.** A quoted
    `description: "x<U+2028> y"` read as `x y`, because YAML 1.1 folds U+2028 as a line break. It
    now reads with the separator kept, and the store's `description` shows `x  y`. U+0085 and
    U+2029 behave the same way. A fact whose value holds a raw control character
    (`description: bell <U+0007> here`) was skipped as
    `malformed fact file f2.md: unacceptable character #x0007 …`. It is now read. Node gives both
    new answers. PyYAML still writes such a value, and the first rewrite adds two spaces, after
    which the value is stable (`docs/porting.md`, *The fact-file codec*).
15. **Command-line error wording is the same on every CPython (3.11, 3.13, 3.14).** On 3.11.15,
    3.13 and 3.14, an invalid choice was quoted with reprs:
    `argument --install: invalid choice: 'nope' (choose from 'claude', 'claude-desktop', 'copilot', 'cursor')`.
    Now, as on 3.12 and Node, it reads `(choose from claude, claude-desktop, copilot, cursor)`.
    This covers `bantamkit-mcp` and `python -m bantamkit.memory`. On 3.13 and 3.14 the memory
    CLI's wrapped usage line printed `{status,list,lint,compact,candidates,merge,archived,archive,restore} ...`
    and now prints `...`. bantamkit now ships CPython 3.12.13's argparse (`bantamkit/_argparse312.py`),
    so the help text and errors no longer depend on the interpreter.
16. **A checkpoint that is not JSON has 3.12's sentence on 3.13 and 3.14.** A shift-work
    checkpoint `{"version": 1,}` was refused on 3.13 and 3.14 with
    `checkpoint is not parseable as JSON: Illegal trailing comma before end of object: line 1 column 14 (char 13)`.
    Now every interpreter writes
    `… Expecting property name enclosed in double quotes: line 1 column 15 (char 14)`. That is
    the 3.12 sentence, which `--suite shiftwork` compares with Node's.
17. **Date errors have 3.12's sentence on 3.14.** On 3.14 the impossible date of entry 13 read
    `day 30 must be in range 1..28 for month 2 in year 2001` (and crashed, as on every
    interpreter). It now reads `day is out of range for month`, the sentence 3.12 gives. 3.14's
    other date sentences (`month must be in 1..12, not 13`, `year must be in 1..9999, not 0`)
    are pinned back to 3.12's the same way.

18. **A lock file is created `0o644`, not executable.** The `.lock` file `exclusive()` creates
    beside an index, a log or retention's state (umask 022) had mode `0o755` and now has `0o644`.
    Node also creates it `0o644`. The file is empty and removed when the lock is released; only a
    lock left by a killed process stays long enough to be seen.
19. **Stale temp files left by a killed writer are deleted.** Every storage writer writes
    `<file>.<pid>.tmp` and renames it over `<file>`. A process killed between the two left the temp
    forever. Now each writer deletes its own leftover temps once they are older than 10 s (the
    lock's stale window): the hot index on each write, the cold index on each `add` / `compact`,
    and retention at the start of each run, which reports each one in `deleted`. Only a regular
    file named `<a file this writer writes>.<digits>.tmp` is deleted; any other name, a directory
    and a fresh temp are kept. Before: a hot-index temp `<sha16>.json.31.tmp` dated 2023 was still
    there after the next write. Now it is gone, and `unrelated.json.32.tmp` beside it is kept.
    Node gives the same answer.
20. **A memory store reached through a dangling symlink gets a new index file.** The hot index is
    named by a hash of the store's real path. For a store path that is a symlink to a missing
    target, 0.40 followed the link (`os.path.realpath`) and named the index after the missing
    target; it now keeps the link as spelled, as Node's `realpath` does. For one such path
    0.40 wrote `893fccfc6afacc12.json` (its source named `missing-target`) and now writes
    `ee0575503420fafd.json` (named `dangle`), the file Node writes. The old file is not read
    again; the index is rebuilt once under the new name, from the same facts.
21. **A hand-edited hot-index file is read as Node reads it.** These files are written only by
    bantamkit; the inputs below are hand edits. A head whose `lens_total` holds `1.0` was rebuilt
    and is now read as `1` and trusted (`refresh` answers `fresh`, not `rebuilt`). A head whose
    `full_at` stamp is spelled with a lowercase `t` and `z` was trusted and is now unreadable, so
    the next refresh rewrites it (`…T…Z`). A postings shard whose run length is `1.0` made every
    query on that shard raise `ValueError: malformed postings`; it now reads as `1` and the query
    answers. Node gives each new answer.
22. **Retention drops an archived job whose recorded file is absolute.** Compaction keeps a job in
    the job cold index while `<root>/<file>` is a file, and now joins the two as Node's
    `path.join` does: an absolute `file` names a path under the root, not the absolute file. A doc
    whose `file` was an absolute path to an existing file (outside the root or inside it) was kept
    and is now dropped, so a later archived search no longer finds it. bantamkit records a
    relative path for every job it archives, so only a hand-built doc has an absolute one. Over
    docs `a` (absolute, outside), `b` (`real.json`), `c` (gone), `d` (`../root/real.json`), `f`
    (absolute, inside) and a later `e`, 0.40 kept `a b d e f` and now keeps `b d e`, as Node does.

23. **A checkpoint path holding `..` is resolved before its repo root is looked for.** Shift work
    runs a relay probe, and looks for a follow-up's `brief_path`, in the checkpoint's repo root:
    the nearest ancestor holding `.git`. For the checkpoint path `<dir>/sub/../checkpoint.json`,
    where `<dir>/sub` holds a `.git` and `<dir>` does not, 0.40 walked up from the path as given
    and took `<dir>/sub`: the probe `test -d sub && touch probe-ran` ran there and failed
    (`clock_in` answered `escalate`), and a follow-up `briefs/F1.md` present only under `<dir>/sub`
    was accepted. The path is now resolved first (`<dir>/checkpoint.json`), so the root is `<dir>`:
    the probe runs there and passes (`brief`, `probe-ran` left in `<dir>`), and the follow-up is
    refused `follow-up F1 names brief briefs/F1.md, which is not a file`. Node gives each new answer
    (owner ruling of 2026-11-28).
24. **A draft's write error names the path as you gave it.** `shiftwork.draft(..., write=True)`
    with checkpoint `<dir>/file//job.json`, where `<dir>/file` is a file, answered `checkpoint
    <dir>/file//job.json unwritable: [Errno 17] File exists: '<dir>/file/job.json'` in 0.40; the
    quoted path is now `'<dir>/file//job.json'`. With `briefs_dir` `<dir>/file/./b` the brief's
    error quoted `'<dir>/file/b/a.md'` and now quotes `'<dir>/file/./b/a.md'`. Only the message
    changed; Node gives the new one (owner ruling of 2026-11-28).
25. **A follow-up `brief_path` ending in a separator is not a file.** `clock_out` with a follow-up
    whose `brief_path` is `briefs/F1.md/` or `briefs/F1.md//`, where `briefs/F1.md` is a file,
    accepted it in 0.40 (`pathlib` dropped the separator). It is now refused `follow-up F1 names
    brief briefs/F1.md/, which is not a file`, because the OS does not open `F1.md/` as a file
    (ENOTDIR). Node gives the same answer, as it did in 0.40 (owner ruling of 2026-11-28).

26. **A library caller's argument of the wrong kind is refused, and nothing is written.**
    `shiftwork.clock_out` takes `handoff_patch`, `follow_ups` and `agreements`. With
    `handoff_patch=5` it raised `TypeError: 'int' object is not iterable`; with `"x"`,
    `ValueError: dictionary update sequence element #0 has length 1; 2 is required`; with
    `follow_ups=True`, a `TypeError`; with a follow-up item `None`, `AttributeError: 'NoneType'
    object has no attribute 'get'`; with `agreements=5`, an `AttributeError`. A falsy value of the
    wrong kind (`handoff_patch=0` or `""`, `follow_ups={}`, `agreements=0`) was read as empty: the
    call answered `ok` and moved the cursor from `N1` to `N2`. Now each answers
    `{"result": "error", "reason": "handoff_patch must be an object"}`, `follow_ups must be a list`,
    `follow_ups[<i>] must be an object` or `agreements must be an object`, and the cursor stays at
    `N1`. `None` is still the empty value. The MCP tools refuse these arguments before this code
    runs, so only a Python caller of the library sees the change. Node's old answer is in *Changed
    (npm)* below.
27. **A follow-up whose `id` is not a string is refused by the work-plan check.** A follow-up with
    `id: ["x"]` raised `TypeError: unhashable type: 'list'` (`{"a": 1}`: `'dict'`); two follow-ups
    with `id: 5`, or with no `id`, answered `follow-up 5 is already a unit` and `follow-up None is
    already a unit`. Now each answers `nodes[3].id must be a string` (the follow-up is the fourth
    node of the graph), the sentence Node already gave and a number `id` always had.
28. **A follow-up's `depends_on` or `touches` of the wrong kind is refused, not read as
    characters.** `depends_on: "N1"` was iterated as `N`, `1` and answered `node F1 depends on N,
    which no node declares`; `touches: "a"` answered `node F1 touches "a",
    which is not a plain relative path` (`{"a":1}` for an object). Now the schema refuses them: `refused to write: JSON does
    not match schema at 'plan/units/3/depends_on': 'N1' is not of type 'array'` (and `…/touches`).
    A `depends_on` that is a list holding a list or an object (`[["x"]]`) raised `TypeError:
    unhashable type`; it now answers `nodes[3].depends_on must be a list of strings`. Node gives
    each new answer, and gave them in 0.40.
29. **`agreements.adopt` and `agreements.retire` of the wrong kind are refused by name.** `adopt:
    "abc"` was iterated and adopted three agreements, `a`, `b` and `c` (the call answered `ok`);
    `retire: {"a1": 1}` was iterated by key and retired `a1`; `retire: "a1"` answered `no
    agreement reads 'a'`; `adopt: [5]` was refused by the schema as `… 'job/agreements/1': 5 is not
    of type 'string'`. Now each answers `agreements.adopt must be a list of strings` or
    `agreements.retire must be a list of strings`, and the agreements are untouched. A retire item
    that is not a string keeps `no agreement reads <repr>`.
30. **A checkpoint path holding a NUL or a lone surrogate is refused as unreadable.** `status`,
    `plan_batches`, `clock_in` and `clock_out` raised `ValueError: embedded null byte` for a NUL
    (`ValueError: lstat: embedded null character in path` from `clock_out`) and `UnicodeEncodeError:
    'utf-8' codec can't encode character '\ud800' in position 133: surrogates not allowed` for a
    lone surrogate. Now each answers `checkpoint unreadable: its path holds a NUL or a lone
    surrogate, which no file name can hold`.
31. **A relay probe no shell can run is refused, at `clock_in` and at `clock_out`.** An open
    question whose `probe` is `true\u0000false` made `clock_in` raise `ValueError: embedded null
    byte` (a lone surrogate: `UnicodeEncodeError`). It now answers `relay probe of open question q
    holds a NUL or a lone surrogate, which no shell command can hold`, checked over every question
    before any probe runs. `clock_out` with such a probe in `handoff_patch.open_questions` accepted
    it (`ok`, cursor moved to `N2`) and every later `clock_in` then raised; it now refuses with
    `clock_in`'s sentence, before the lock, and the checkpoint stays at `N1`.
32. **A draft write refuses a path or text it cannot write.** `shiftwork.draft(…, write=True)` over a
    brief whose text holds a lone surrogate raised `UnicodeEncodeError: 'utf-8' codec can't encode
    character '\ud800' in position 13: surrogates not allowed`; a NUL in the checkpoint path, the
    briefs directory or a ticket id raised `ValueError` (`lstat: embedded null character in path`,
    `mkdir: …`, `embedded null byte`). Now the answer is `brief <dir>/b/a.md unwritable: its text
    holds a lone surrogate, which UTF-8 cannot encode` or `checkpoint <path> unwritable: its path
    holds a NUL or a lone surrogate, which no file name can hold` (`brief <path> unwritable: …`
    for a brief), before the first file call.
33. **A non-finite figure on the ledger refuses a capped candidate, and an uncapped one is not
    read.** Only a hand edit writes `{"unit":"K1","tokens":Infinity}` (`1e400` reads as infinity) into
    `<checkpoint>.log.jsonl`. `clock_in` of a candidate whose `candidate_budget` caps `tokens`
    raised `OverflowError: cannot convert float infinity to integer` (`NaN`: `ValueError: cannot
    convert float NaN to integer`), and a `-Infinity` line was briefed as if nothing was spent.
    Now each answers `candidate K1 budget tokens spent is not a finite number on the ledger; correct
    the ledger line or drop the candidate`. A line `{"unit":"K1","tokens":1,"duration_ms":NaN}`,
    where `duration_ms` is not capped, raised `ValueError` and now briefs. The spend of such a line
    is unknown, so `experiment.spent` answers `None` for that dimension, never 0.
34. **The job budget spells a sum past 2^53 as JavaScript does.** For a ledger of
    `{"unit":"N1","tokens":99999999999999999999}` and `{"unit":"N2","tokens":9007199254740993}`
    under `job.budget.tokens` 100000, 0.40 answered `budget tokens spent: 100009007199254740992 of
    100000; raise job.budget or stop the job`; now `…100009007199254740000 of 100000…`, Node's
    answer. This moved with the generated job budget (G1), not with shift work; no earlier entry
    covered it, and the answer on the tree before G5 (`70ebd8fa`) is already the new one.
35. **The review hint reads a hand-edited ledger as JavaScript does.** For a clock-out line
    `{"unit":"B","status":"failed","agent_id":5.0}` the hint's `thread` was written `5.0`, and for
    `agent_id` `1152921504606846976` it was `1152921504606846976`; now `5` and
    `1.152921504606847e+18`. A later line `{"unit":5,"status":"done"}` (or `5.0`) was no writer of
    unit `"5"`, so a reviewed member sharing a path with it read `changed: false`; it now reads
    `changed: true`, because JavaScript's `String(5)` is `"5"`. A line with `unit` 6 still matches no
    one. Node gives each new answer, and gave them in 0.40 (owner ruling of 2026-11-27).
36. **The roles a draft declares are sorted by UTF-16 code unit.** A ticket naming an undeclared
    role over `job.roles` of `implementer`, `é`, U+FFFF and `😀` answered `declared is implementer,
    é, <U+FFFF>, 😀` and now answers `declared is implementer, é, 😀, <U+FFFF>`: JavaScript's `sort`
    puts the astral key before U+FFFF. Node gives the new order (owner ruling of 2026-11-27).
37. **A `job.budget` limit written as a float answers integers.** A checkpoint with
    `job.budget` `{"tokens": 100000.0, "units": 3.0}` and an empty ledger: 0.40's
    `shiftwork_plan` answered `"limit": {"tokens": 100000.0, "units": 3.0}`, `"remaining":
    {"tokens": 100000.0, "units": 3.0}` and `"affordable": 1.0`; now `100000`, `3`, `100000`,
    `3` and `"affordable": 1`, the npm package's answer. The checkpoint schema types each
    dimension `integer`, which admits an integral float, so the spelling reached the view.
    This moved with the generated job budget (G1, J87-1G in `docs/porting.md`).
38. **A `job.budget` limit past 2^53 is the nearest double.** `job.budget` `{"tokens":
    9007199254740993}`: 0.40 answered `"limit": {"tokens": 9007199254740993}` and the same
    `remaining`; now `9007199254740992.0` for both (`affordable` stays `150119987579`), the npm
    package's answer. Also G1.
39. **A non-finite figure on the ledger counts 0 in the job budget, not a crash.** Under
    `job.budget` `{"tokens": 100000}`, a ledger line `{"unit": "CF1", "tokens": Infinity, ...}`
    made `shiftwork_plan` and `clock_in` raise `OverflowError: cannot convert float infinity to
    integer` (`NaN`: `ValueError: cannot convert float NaN to integer`). Now the figure counts 0,
    as a string or a boolean already did: `spent.tokens` `0`, `per_unit` `0`, `affordable`
    `null`, and `clock_in` briefs. The npm package gives the same answer. A candidate's
    `experiment.spent` is the other way round: it calls such a figure unknown and refuses
    (entry 33). Also G1.
40. **The shift-work functions take what 0.40 took through `json.dumps`, with a few edge-case
    differences.** A tuple is still a list, and a subclass of `str`, `int`, `float`, `dict` or
    `list` (a str-`Enum` `model`, an `IntEnum` `tokens`) is still its value: accounting
    `{"t": (1, 2)}` writes `"t": [1, 2]`, as 0.40's did. `draft` refuses a tuple or a set
    where 0.40 tested `isinstance`, with the same sentences in the same order: `tickets must be
    a non-empty list`, `tickets[0] must be an object`, `nodes[0].depends_on must be a list of
    strings`, `repo must be an object`, `artifacts must be a list` (owner rulings of 2026-11-29). Six inputs 0.40 answered by accident answer otherwise now:
    - `clock_out(..., handoff_patch=(("next_action", "x"),), ...)` was applied as a patch; now
      `handoff_patch must be an object`.
    - `agreements=(("adopt", ["a"]),)` raised `AttributeError: 'tuple' object has no attribute
      'get'`; now `agreements must be an object`.
    - `follow_ups=[{...}, {1}]` raised `AttributeError: 'set' object has no attribute 'get'`; now
      `TypeError: shiftwork takes JSON values; set is not one`.
    - accounting `{"tokens": 1, "duration_ms": 1, "x": {5: "x"}}` wrote `"x": {"5": "x"}`; now
      `TypeError: shiftwork takes JSON values; dict is not one` (a dict key must be a string).
    - `draft` with a ticket `id` that is a str-`Enum` member `SE.A` (value `"a"`) wrote the brief
      to `.shiftwork/briefs/SE.A.md`; now `.shiftwork/briefs/a.md`, the id's value.
    - `draft(..., checkpoint=Path("x.json"))` answered `checkpoint must be a non-empty string`;
      now `TypeError: shiftwork takes JSON values; PosixPath is not one`.

    And a value `json.dumps` cannot write is still a `TypeError`, with new wording: a set,
    frozenset, bytes, an object or a `Path` in accounting, a set in `handoff_patch` or in
    `job.constraints` raised `TypeError: Object of type set is not JSON serializable` (the type's
    name in each), and a tuple dict key `TypeError: keys must be str, int, float, bool or None,
    not tuple`; each now raises `TypeError: shiftwork takes JSON values; <type> is not one`
    (`dict` for the tuple key). The npm package takes JSON only, so none of these has an npm
    counterpart.

Entries 41 to 63 are the skill catalogue, generated in #316 G6 (J94-3 to J94-9). Each answer
moved to the npm package's by an owner ruling: the 25 skill divergences J94-1 pinned (2026-11-29),
J94-2's five frontmatter divergences (2026-11-30), and the answers generation moved without a
ruling, which the owner ruled Python as Node on 2026-12-02. Every "before" was run on the 0.40.0
source, every "after" on this tree and on Node, with the same input. J94-1's item 14 (a
store path through `..` in `skill_roots`) is not an entry: the 0.40 Python already gave the answer
both runtimes give now (the user root alone), and the owner accepted that answer on 2026-12-02.

41. **A `SKILL.md` whose `metadata` holds a nested value is not a readable skill.** `validate` of
    a skill whose frontmatter has `metadata:` / `  bantamkit-x:` / `    deep: v` (or a block
    sequence under the key) answered `metadata bantamkit-x must be a string` in 0.40; it now
    answers `SKILL.md frontmatter is not a readable mapping`. The skill file reads its frontmatter
    with the fact-file codec alone, as the npm package does, and no longer falls back to PyYAML.
    The skill layer skips such a skill on both runtimes, as before.
42. **A CR or U+0085 inside a frontmatter value is kept as text.** `description: "x<CR>y"` and
    `description: "x<U+0085>y"` were read as `x y` (PyYAML folds the break to a space); they are
    now `x\ry` and `x\u0085y`. A plain value broken by U+2028 and continued on an indented line,
    `description: x<U+2028>  y`, was `x\u2028y` and is now `x\u2028  y`.
43. **A line under an empty-valued key that the codec does not read is refused.** `metadata:` /
    `  ...` raised `SKILL.md metadata is not a mapping`; it now raises `SKILL.md frontmatter is not
    a readable mapping`.
44. **A metadata key `__proto__` is dropped.** `metadata:` / `  bantamkit-a: z` / `  __proto__: x`
    gave `metadata` `{"__proto__": "x", "bantamkit-a": "z"}`; it is now `{"bantamkit-a": "z"}`.
45. **A metadata key the codec cannot read is refused.** `metadata:` / `  0o17: x` gave
    `{"0o17": "x"}`, and the keys `"q"`, `a b` and `é` were read the same way; each now raises
    `SKILL.md frontmatter is not a readable mapping`.
46. **An invalid date as a metadata key is refused, not a crash.** `metadata:` / `  2026-02-30: x`
    raised `ValueError: day is out of range for month` out of `parse_skill`; it now raises
    `SKILL.md frontmatter is not a readable mapping` (`SkillFileError`).
47. **A NUL in a skill directory's path is Node's `TypeError`.** `write_dir_atomic` of a target
    `skills/a<NUL>b` raised `ValueError: mkdir: embedded null character in path`; it now raises
    `TypeError: The argument 'path' must be a string, Uint8Array, or URL without null bytes.
    Received '<path>'`.
48. **Undo removes a backup that is a symbolic link once it is restored.** `undo` of a skill whose
    backup `backups/a-b/20261129T120000.000Z` is a link to a directory answered `restored a-b from
    its backup of 20261129T120000.000Z` and left the link in place; it answers the same and the
    link is gone, as a restored directory backup is.
49. **An integer at 2^53 in `skills-state.json` is written as a double.** `write_state` with
    `"big": 9007199254740992` wrote `"big": 9007199254740992`; it now writes `"big":
    9007199254740992.0`, the npm package's bytes.
50. **A skill directory that is a symbolic-link loop is skipped.** A skills root holding
    `a-b -> a-b` beside a good skill `c-d` raised `OSError` (ELOOP) out of the `[skill]` layer; it
    now offers `c-d` (`count` 1, `skipped` empty).
51. **A project root under a working directory spelled with `..` is found.** `own_roots` with
    `cwd` `proj/x/..`, where `proj/x` does not exist, answered only the user root
    `<home>/.bantamkit/skills`; it now answers `<proj>/.bantamkit/skills` first, as `path.join`
    collapses the `..`.
52. **A promotion link path is answered for every source.** `link_path('/h/x/../.bantamkit/skills/a-b')`
    was `/h/x/../.claude/skills/a-b`; it is now `/h/.claude/skills/a-b`. A source with fewer than
    three parts or in Windows spelling raised `IndexError: 2`: `skills/a-b` and `a-b` now answer
    `.claude/skills/a-b`, `/skills/a-b` answers `/.claude/skills/a-b`, and
    `C:\Users\u\.bantamkit\skills\a-b` answers `.claude/skills/C:\Users\u\.bantamkit\skills\a-b`.
53. **Removing a symlinked skill removes its set-aside link.** Uninstalling a skill whose
    directory `skills/a-b` is a link to `../elsewhere/a-b` left `skills/a-b.old-<pid>-<n>`, a link,
    behind; it is now removed. The target `elsewhere/a-b` is kept in both.
54. **An install time outside the years 1 to 9999 is spelled as JavaScript spells it.** The
    installer's timestamp of `-62135596800001` ms and of `253402300800000` ms raised
    `OverflowError: date value out of range`; they are now `0000-12-31T23:59:59.999Z` and
    `+010000-01-01T00:00:00.000Z`.
55. **The miner's repository key is the on-disk spelling.** On a case-insensitive file system,
    `repo_key` of `REAL` where the directory is `real` answered `<dir>/REAL/.git`; it now answers
    `<dir>/real/.git` (`realpath` asks the file system, as the npm package does).
56. **A working directory that is a case variant of the home is not a project.** The host's
    gather with home `home` and cwd `HOME` (the same directory on a case-insensitive file system)
    listed a `project` root `<dir>/HOME/.claude/skills` beside the `user` root; it now lists the
    `user` root alone.
57. **A set-aside skill directory whose name holds a line feed is skipped silently.** A skills root
    holding `a<LF>b.tmp-1-2/SKILL.md` listed it, read it and named it in `skipped` (`count` 2); it
    is now left out as every set-aside directory is (`count` 1). A name with no trailing
    `-<digits>-<digits>` is still read and skipped as malformed.
58. **The skill drafter's gate does not fall back from an unusable `TMPDIR`.** With `TMPDIR` a
    directory it cannot write, a missing directory, or a file, the gate answered `ok` (Python's
    `tempfile` fell back to `/tmp`); it now raises the error of creating its scratch directory
    there, `EACCES`, `ENOENT` and `ENOTDIR`, as the npm package does. A `TMPDIR` with a trailing
    slash still works.
59. **A cluster record whose `evidence` or `pitfalls` is a number or a boolean has none.** The
    bundle of `{"id": "c", "evidence": 5, "pitfalls": true, "keywords": ["k"]}` raised
    `TypeError`; it now has `"evidence": []` and `"pitfalls": []`.
60. **A tune prompt prints its counts as JavaScript does.** Counts `injects` `None`,
    `false_fires` `True`, `misses` `False` printed `The counts: None injections, True of them in a
    session that never used it; False pieces of its work done without it.`; they now print `0
    injections, true of them ...; false pieces ...`. A count `2.0`, `-0.0` or `nan` printed `2.0`,
    `-0.0`, `nan` and now prints `2`, `0`, `NaN`.
61. **The skill files under a home spelled with `..` or a leading `//` are where `path.join` puts
    them.** The drafts log, the proposals file, the audit record and the hand-off file
    (`drafts_log`, `target_root`, `proposals_path`, `write_proposals`, `skillreport.state_path`,
    `skillpropose.handoff_path`) kept the spelling: home `/x/../h` gave
    `/x/../h/.bantamkit/skill-audit.json` and home `//x//` gave `//x/.bantamkit/skill-audit.json`;
    they are now `/h/.bantamkit/skill-audit.json` and `/x/.bantamkit/skill-audit.json`. So under a
    home spelled `<link>/../h`, where `<link>` points into another directory, the drafts log and
    the proposals file were written under the link target's parent and are now written under the
    lexical `h`, and the daily audit, which wrote no record there, writes
    `h/.bantamkit/skill-audit.json`.
62. **A skill whose `promoted` is `0` counts as promoted.** The `skills:` status line over a state
    whose skills hold `promoted` `0`, `""`, `[]`, `{}`, `false`, `null` and nothing said `3
    promoted`; it now says `4 promoted` (`0` counted, as JavaScript's `!== null && !== false`
    counts it).
63. **Library calls with values the npm types exclude answer as the npm package does.** These
    shapes reach only a Python caller who builds the value by hand: `skilldraft.evidence_ids({})`
    returned an empty set and now raises `TypeError`, as the npm package's `evidenceIds({})` throws
    one (the sentences differ: Python's names the generated code's `_JsUndefined`, Node's says
    `b.evidence is not iterable`); an evidence entry that is not a mapping
    (`{"evidence": [{"id": "a"}, 5], "pitfalls": []}`) now adds the generated code's `undefined`
    value beside `"a"`; `bundle_json({"k": (1, 2)})` wrote a list and now raises `TypeError`
    (`cannot lift object into a PyValue`); `skillinstall.live_auto` and `skillmine.draft_candidate`
    of a list or a string raised `AttributeError` and now answer `[]` and `None`;
    `skillreport.surface_key` of a finding whose `kind` and `detail` are `1.0` and `2.0` answered
    `1.0\ta\t2.0` and now answers `1\ta\t2`.
64. **The improve step reads a proposals record whose `evidence` is a number or a boolean as having
    none.** `skillinstall.improve_step` over an installed skill whose cluster record held
    `"evidence": 5` (or `1.5`, `true`) raised `TypeError`; it now reads it as no evidence, as the
    npm package does, and goes on with the record's steps and keywords. The daily run was not
    affected: its miner drops such a record before the step.
65. **A touch log row or seq counter whose `seq` is a whole number written as a float counts.**
    `TouchLog.tail` dropped a row whose `seq` was written `1e20`; it now answers it, as the npm
    package does (a `-0` was already kept). `touch.log.current_seq` over a counter file holding
    `{"seq":3.0}` answered `0` (so the next touch row was seq 1); it now answers `3`, and
    `{"seq":1e20}` answers `1e20`. bantamkit writes both as integers; only a hand-edited or foreign
    file has such a `seq`.
66. **Reply-native's status line and the touch summaries answer as the npm package.**
    `bantamkit_status`'s reply-native line over a hand-edited `reply-native.json` record of another
    shape (`lang: null` with `mode: fixed`, `parts` a string, `mode: null`, `rawLang: false`) now
    reads `the last record is unreadable` instead of rendering `None` or `False`.
    `touch.summary.cap_bytes`, `last_session_line` and `compact_line` no longer raise
    UnicodeEncodeError on a lone surrogate (it counts as U+FFFD's three bytes); the SessionStart
    hook still leaves such a line out. `last_session_line`'s ValueError for a `now` that is not a
    ledger stamp quotes the stamp in double quotes.
67. **The touch log names a repository and a file by their on-disk spelling, and git is bounded.**
    On a case-insensitive disk, `touch.repo.find_repo` from a cwd spelled in another case answered
    that spelling as the top and hashed it into the repo id; it now answers the on-disk spelling
    and its id (a canonical cwd's id is unchanged), and `relpath` of a file spelled in another case
    answers its path instead of None, so the hook records the touch. A linked worktree whose `.git`
    file starts with a BOM is found. A file name holding a lone surrogate (high or low) gets no
    touch row (a lone low one was recorded). `head_print` reads `.git/HEAD` raw, so a CR inside it
    no longer reads as a line end. `git` answers None when git writes more than 64 MiB, and reads
    no more than that. A `git --version` probe that times out is kept for a minute
    (`git-probe.json` holds `{"key", "timeout": true}`), where 0.40 kept it as `ok: false` for ten
    minutes (owner rulings of 2026-12-04, Q1, Q7, Q13, Q14, Q15).
68. **The touch graph's hash takes a lone surrogate, and `memory_recall({file})` reads a hand-edited
    graph as the npm package does.** `touch.graph.sha16_text("a\ud800b")` raised
    UnicodeEncodeError; it now answers `05087813392efc16`, a lone surrogate (high or low) hashed as
    U+FFFD, the npm package's answer (owner ruling of 2026-12-04, Q8). `memory_recall({file})` over a
    graph cache file edited by hand so that a file's strong entry is not a list (`"a.ts": 5`) or its
    weak entry not an object (`"a.ts": ["f1"]`), its prints left matching, raised TypeError or
    AttributeError; it now reads no edge from that entry and answers, as the npm package did (ruled
    2026-12-05, finding F6; since J95-F `touch.recallfile.linked_names` called directly answers too,
    entry 73). The graph file's bytes do not change.
69. **The hook compares directories as the disk spells them.** With `HOME` spelled in another
    case than the disk holds (`homedir` for `HomeDir`), or NFC where the disk holds NFD, a hook
    run whose cwd is that home read the profile store and the project store as two stores. 0.40:
    with the payload's cwd spelled as the disk spells it, SessionStart exported the profile into
    the host's native memory directory (`nativeExported: 1`) and Stop previewed a dream merging
    the store into itself (`dream-preview`, `wouldMerge: 1`); with it spelled as `HOME` is,
    SessionStart exported nothing. Now `_real_dir` answers the on-disk spelling, as the npm
    package does: no export and `dream-skip` (`single-layer`) in the first case, the export in
    the second (owner ruling of 2026-12-04, Q1, the `realDir` half).
70. **The hook reads an odd payload as the npm package does.** Its dispatch is now generated
    (`bantamkit/_generated/hookadapter.py`). A payload with no `hook_event_name` (empty stdin, a
    top-level array) is logged as `{"action": "ignored"}`; 0.40 logged `"event": null` as well
    (Q3). A Read whose `file_path` holds a NUL is a missing file and nothing is logged; 0.40
    logged an `error` record, `ValueError: stat: embedded null character in path` (Q4). A
    `cwd` that is not a string is treated as absent: the hook reads the process cwd, and the usage
    event's `project` is `""`; 0.40 named a project from the value (`"x"` for `["x"]`) (Q5).
71. **The hook answers four more odd inputs as the npm package does** (owner rulings of 2026-12-05,
    H1-H4 and the lone-low-surrogate row). A payload holding `NaN` or `Infinity` is a parse error
    (`{"event": "parse-error", ...}`, nothing dispatched); 0.40 dispatched it (the usage event was
    written). A PostToolUse `tool_name` that is a list or an object logs the usage event (tool `?`)
    and nothing else; 0.40 also logged `TypeError: unhashable type` as an `error` record. An
    `OSError` out of the native mirror's save (a store whose `index.md` is a directory) is logged
    `mirror-refused` with its reason; 0.40 logged an `error` record (`IsADirectoryError`). A
    SessionStart after a touch row whose path holds a lone low surrogate (`Src/\udc80.ts`) injects
    `[bantamkit touch] last session here (...): edited 1 file — Src/\udc80.ts` (450 bytes); 0.40
    dropped the line (344 bytes), and an emitted lone surrogate is now escaped as `\udc80` where
    0.40 raised UnicodeEncodeError.
72. **A path or cwd holding a NUL is read as the npm package reads it** (F1). `touch.repo.find_repo`
    of a cwd holding a NUL, or a lone surrogate the OS cannot encode (`/repo/a\0b`, `/repo/x\ud800`),
    answers the repository above it; 0.40 answered None. `relpath(repo, "/repo/Src/a\0b.ts")` answers
    `Src/a\u0000b.ts`; 0.40 answered None, so an Edit of such a path now writes that touch row.
    The hook process answers a cwd holding a lone surrogate (high, `x\ud800y`, or low, `x\udc80y`)
    as the npm package does on every event: PostToolUse writes its touch row and usage event,
    UserPromptSubmit and Stop answer normally (a dream preview), and SessionStart injects with no
    warning. 0.40 logged `UnicodeEncodeError` as `error` on PostToolUse and UserPromptSubmit (and on
    Stop for the low one), dream-skipped Stop as `unresolved-store` for the high one, and warned on
    SessionStart (`'utf-8' codec can't encode character '\ud800' …`) before injecting.
73. **The turn snapshot and `linked_names` answer as the npm package does** (F2-F6).
    `touch.bashturn.changed` compares entries as JSON text (`[..., true]` against `[..., 1]` is a
    change; a `null` entry against none is a change); 0.40 compared with `!=`. `save_turn` writes
    integer-like keys first (`{"2":…,"10":…,"a":…}`); 0.40 wrote `sort_keys` order (`"10"`
    first). `load_turn` refuses a turn file holding `NaN` (None) and answers integer-like keys
    first; 0.40 read the `NaN` and kept the file's order. `touch.recallfile.linked_names` with a
    `now` that is not a ledger stamp answers (NaN weights) and over a mis-shaped graph entry answers
    no edges; 0.40 raised ValueError, AttributeError or TypeError.
74. **The host's auto-memory directory is read as the npm package reads it** (S1-S5).
    `CLAUDE_COWORK_MEMORY_PATH_OVERRIDE` and `autoMemoryDirectory` are trimmed as JavaScript trims:
    a U+FEFF edge is trimmed, a U+0085 or U+001C-U+001F edge is kept (0.40: the reverse), and a
    `~/.claude/settings.json` holding `NaN` or `Infinity` is not read. `bantamkit_status` follows:
    with such a settings file `host data off` (0.40: `on`); with an override that is only U+FEFF
    `off` (0.40: `on`), only U+0085 `on` (0.40: `off`). `hooknative._real_dir` of a dangling link
    answers the link (0.40: its target) and of a path holding a NUL the path (0.40: ValueError);
    `_native_fact_text` escapes a lone surrogate (`\udc80`; 0.40 wrote it raw).
75. **On Windows, links are typed as Node types them** (W1-W3, win32 realpath; unmeasured on
    Windows). A directory entry that is any reparse point (a cloud placeholder, a dedup file, an app
    execution alias) is a link; `lstatSync` reports a reparse point as a link only where libuv reads
    one (a symlink, a junction to a drive, an app execution alias) and follows a volume mount point;
    `readlinkSync` of a junction answers `C:\t`, not `\\?\C:\t`; the hook's mirror check
    resolves a path as Node's `realDir` does.
76. **The `--statusline` line reads the event log as the npm package does** (accepted by the owner
    on 2026-12-04). A log line that starts with a UTF-8 BOM is a record: a log of one such
    `refused-budget` line reads `bantamkit Degraded 🟠 · 1 event · 1 problem · memory_save
    refused-budget`; 0.40 read `event log empty`. A line holding `NaN` or `Infinity` is not a
    record (that log reads `event log empty`; 0.40 counted it). A line nested deeper than Python's
    recursion limit is skipped; 0.40 answered `bantamkit Unknown ⚪ · state unavailable` for the
    whole line. A FIFO as the event log reads `event log empty`; 0.40 read `event log unreadable`.
77. **On Windows, a directory junction is not walked through** (unmeasured on Windows). Retention
    no longer enters a junction inside `.shiftwork/briefs-<job>` or `notes-<job>` when it archives
    a closed job, so the files of the junction's target are neither bundled nor deleted; 0.40
    walked into it. Replacing or rewriting a skill directory that is a junction is refused (`no
    skill at …`); 0.40 swapped it as a skill directory. The skill catalogue's walks no longer enter
    a junction, and on Python 3.11 the catalogue audit counts a junctioned skill as reached
    through a link, as 0.40 already did on 3.12 and later.
78. **On Windows, the hook's usage-event prune does not walk through a reparse point**
    (unmeasured on Windows). Past the 4,000,000-byte cap, the prune's walk of
    `~/.claude/projects` no longer enters a junction or another reparse-point directory, so a
    transcript under one does not count as present and its session's lines are kept; 0.40 walked
    into it.
79. **A MIME `charset` label holding a NUL is read as UTF-8** (#344). An `.eml` / `.mht` part
    labelled `charset="UTF-8<NUL>"` now reads as UTF-8 text (`café`), as an unknown label does;
    0.40 raised `ValueError: embedded null character` out of `docread.extract` (and the
    `document_read` tool). `sniff` is unchanged (`mhtml`).
80. **`relpath` of a dangling symlink answers the link** (owner ruling G7-3 of 2026-12-10).
    `touch.repo.relpath(repo, "<top>/dangle")`, where `dangle` is a symlink to a path that does not
    exist, answers `dangle`, as the npm package does; 0.40 answered its target's path (`nowhere`
    for a link to `<top>/nowhere`) or None when the target lies outside the repository. A
    PostToolUse Edit or Write of such a path now writes the touch row `dangle` (0.40: `nowhere`).
81. **Four direct calls with a non-finite or huge number answer as the npm package does** (owner
    ruling G7-4 of 2026-12-10; no tool passes these values). `touch.summary.age_text(nan)` answers
    `NaN d ago` (0.40: `just now`) and `age_text(inf)` `Infinity d ago` (0.40: ValueError);
    `touch.summary.cap_bytes("abc", nan)` answers `""` (0.40: TypeError); `touch.context.window`
    over rows with `seq` `2**60` and `2**60 - 1` at `2**60` answers `[]` (0.40:
    `['Src/a.ts', 'b']`), since the npm package's numbers are doubles.
82. **A zip member name flagged UTF-8 that is not UTF-8 is refused in the reader's words** (owner
    ruling G8 DZ3 of 2026-12-10, "neither"). `docread.sniff` and `docread.extract` of an `.xlsx`
    whose central directory holds the name `bad\xff\xfename.xml` with flag bit 11 raise
    `DocumentReadError: <file> is a zip but the name of one of its members (b'bad\xff\xfename.xml')
    is flagged UTF-8 and is not UTF-8, so this reader cannot read it`, the npm package's sentence
    too; 0.40 let `UnicodeDecodeError: 'utf-8' codec can't decode byte 0xff in position 3: invalid
    start byte` escape both (the npm package read the workbook).
83. **An XML part declared Shift_JIS is read, and one declared UTF-7 is refused as unknown, as the
    npm package does** (owner ruling G8 DX5 of 2026-12-10, "Node"). `docread.extract` of an `.xlsx`
    whose sheet starts `<?xml version="1.0" encoding="Shift_JIS"?>` (or `sjis`, `shift-jis`,
    `x-sjis`, `csshiftjis`, `MS932`, `windows-31j`) reads its text (`日本`); 0.40 let `ValueError:
    multi-byte encodings are not supported` escape. The bytes are decoded as the npm package's
    decoder does (cp932, except that the single bytes 0x80, 0xA0 and 0xFD-0xFF are not well-formed
    and 0x1A / 0x1C / 0x7F read as U+001C / U+007F / U+001A). Declared `UTF-7` (or `utf7`, `u7`,
    `unicode-1-1-utf-7`, `csunicode11utf7`): `LookupError: unknown encoding: utf-7` (0.40:
    `ValueError: multi-byte encodings are not supported`). EUC-JP, GBK and Big5 are unchanged.
84. **An XML part declared windows-874 is read, on every Python** (owner ruling G8 DX6 of
    2026-12-10, "Node"). `docread.extract` of an `.xlsx` whose sheet declares `windows-874` (or
    `dos-874`, `iso885911`) reads its text (`ไทย`); 0.40 let `LookupError: unknown encoding:
    windows-874` escape on CPython 3.11-3.13, and on 3.14 refused the bytes cp874 has no character
    for (0x81-0x84, 0x86-0x90, 0x98-0x9F), which now read as the code points of the same value; 0x85 and 0x91-0x97
    keep their cp874 characters.
85. **A MIME part labelled with a text codec that is not a character set is read as UTF-8** (owner
    rulings G8 DC3-DC5 of 2026-12-10, "Node (UTF-8)"). `docread.extract` of an MHTML / `.eml`
    part labelled `charset=unicode_escape`, `raw_unicode_escape`, `charmap` or `punycode` decodes
    its bytes as UTF-8 with replacement, as the npm package does: `caf\u00e9` under
    `unicode_escape` reads `caf\u00e9` (0.40: `café`), and a body escaping a lone surrogate
    (`A\ud800B`) is read (0.40 let `UnicodeEncodeError: 'utf-8' codec can't encode character
    '\ud800' in position 1: surrogates not allowed` escape); `caf\xc3\xa9` under `charmap` reads
    `café` (0.40: `cafÃ©`); `bcher-kva` under `punycode` reads `bcher-kva` (0.40: `bücher`).
86. **HTML is read by CPython 3.12.13's `HTMLParser` on every Python** (owner ruling G8 DH1 of
    2026-12-10). `docread.extract` of an HTML page or MHTML part parses with 3.12.13's
    `html.parser`, vendored as `bantamkit._htmlparser312`, on 3.11, 3.13 and 3.14 too, as the npm
    package does. Only CPython 3.13.x and 3.14.x move: `<p>a</p><!--><p>b</p><!---><p>c</p>` reads
    `a`, `c` (0.40 on 3.13/3.14: `a`, `b`, `c`), `<!--->x<!--x--!-->` reads no row (0.40 there:
    `x`); 3.11 and 3.12 answer as before.
87. **The relationships of a member named with `.` / `..` segments are found where the npm
    package finds them** (owner ruling G8 of 2026-12-10, "`.rels` of a `.`/`..` member name:
    Node"). A workbook whose sheet is reached through a `/`-rooted Target written as
    `xl/./worksheets/sheet1.xml` has its drawing relationships read from the normalised
    `xl/worksheets/_rels/sheet1.xml.rels` (0.40: `xl/./worksheets/_rels/sheet1.xml.rels`), so the
    part's `media` omission counts the image in a package that keeps them there, and no longer in
    one that keeps them at the path as written. Members without such a segment are unchanged.
88. **The repo map answers for a path holding a NUL instead of raising** (owner ruling G8 of
    2026-12-10, the repomap NUL calls: "Node"). `repo_map(root)` over a root holding a NUL answers an
    empty map (0.40: `ValueError: scandir: embedded null character in path`); a `files` entry
    holding a NUL is counted under `unreadable-bytes` and the rest of the list is mapped (0.40:
    `ValueError: stat: embedded null character in path`). A direct `walk_sources` call over such a
    root still raises (not ruled).
89. **`None` for a repo-map option is its default** (owner ruling G8 of 2026-12-10, the repomap
    `None` options: "Node"). `repo_map(root, budget=None)`, `damping=None`, `iterations=None` or
    `per_file=None` maps the tree as if the option were omitted and reports the default
    (`budget` 4000, `damping` 0.2, `iterations` 30, `per_file` 4). 0.40 raised a `TypeError`
    (`'>' not supported between instances of 'int' and 'NoneType'`, `unsupported operand type(s)
    for *: 'NoneType' and 'float'`, `'NoneType' object cannot be interpreted as an integer`, `'<='
    not supported between instances of 'NoneType' and 'int'`), or over an empty tree reported the
    `None` it was given (any of the four). `iterations=None` beside a `per_file` the map cannot use
    (`'x'`) now raises what that `per_file` alone raises.
90. **A repo-map `iterations` or `per_file` that is not an integer is refused in one sentence**
    (owner ruling G8 of 2026-12-10, the repomap non-integer calls: both runtimes refuse, one
    sentence). A finite float that is not an integer raises `TypeError: iterations must be an
    integer; got 2.5` where the tree has a file to rank, and `TypeError: per_file must be an
    integer; got 1.5` where a file holds more definitions than `per_file` (0.40: `'float' object
    cannot be interpreted as an integer` and `slice indices must be integers or None or have an
    __index__ method`). Over an empty tree, or with nothing to cut, the map is answered as before.
    `2.0`, NaN and the infinities are not in the ruling and answer as before.
95. **A version part is a number only in ASCII digits** (owner ruling of 2026-12-10, #316 G9 V2 /
    V3). The dotted-version compare behind `--update`, `--install` and the update line read a
    part `str.isdigit()` accepts as a number: `compare_versions("1.²", "1.2")` raised
    `ValueError: invalid literal for int()` and `compare_versions("1.٣", "1.3")` answered `0`.
    Both now answer `1`: such a part is text, which sorts after every number. Parts past 2^53 are
    still compared exactly, and text parts by code point; the npm package now does both too
    (*Changed (npm)*, entry 30).
96. **The update record is read as the npm package reads it** (owner ruling of 2026-12-10, #316 G9
    U1, U2, U4). `~/.bantamkit/update-check.json` holding `NaN` or `Infinity` anywhere is
    unreadable (`update: the update record could not be read.`); 0.40 read it and answered from
    it. So `--update` (`selfupdate.record_update`) replaces a record holding `NaN` or nested past
    the limit with a fresh one, dropping its `npm` entry and its record-level `checked_at`; 0.40
    kept them beside the new `pypi` entry (`NaN`) or raised `RecursionError` (nested). A `latest` or `checked_at` padded with U+001C-U+001F or U+0085 is no longer stripped of
    them, so the record is unreadable; 0.40 stripped them. A record nested deeper than 9,997
    levels (or than the interpreter can parse) is unreadable; 0.40 raised `RecursionError` out of
    `update_status` and the `bantamkit_status` tool. A `latest` led by U+FEFF is still unreadable
    (U3); the npm package now answers that too (*Changed (npm)*, entry 31).
97. **`--update` strips the index's version and the installer's words of the same whitespace as
    the npm package** (owner ruling of 2026-12-10, #316 G9 U2 / U3). A version in pip's report
    padded with U+0085 or U+001C-U+001F keeps it (`"\x850.36.0\x85"`), so pip is asked for that
    spelling and the read-back refuses (`the update command exited 0 but did not install …`);
    0.40 stripped it to `0.36.0` and upgraded. Installer output of only U+0085 and spaces is
    printed (`\x85`); 0.40 printed `(nothing)`.
98. **`--mcp-report` reads the host log's numbers and tool names as the npm package does** (owner
    ruling of 2026-12-10, #316 G9 M1 / M3). Only ASCII digits are digits: a host line
    `completed successfully in ٥١ms` is no completion (the call counts as incomplete) and a stamp
    in Arabic-Indic digits is no stamp (the line is unclassified); 0.40 read both as numbers. A
    failure message holding CR or U+2028 after its colon and a second `' failed after Ns:` beyond
    it is a failed call of the tool before the first one; 0.40's capture ran on to the second, was
    no tool name, and left the call incomplete.
99. **`--mcp-report` counts a host-log line nested too deeply instead of failing** (owner ruling of
    2026-12-10, #316 G9 M2). A line nested 100,000 levels deep is counted as unparsable and the
    report is printed; 0.40 died with a `RecursionError` traceback (exit 1, no report). The same
    holds for a line of bantamkit's own event log: it is counted in `event-records-unreadable`
    (`mcpreport.parse_event_line` answers `None`), where 0.40 died with the same traceback.
100. **`mcpreport.render` prints a float window as the npm package does** (owner ruling of
    2026-12-10, #316 G9). `Join(250.0)` prints `window-ms: 250`; 0.40 printed `250.0`. A report
    built from the logs only ever prints integers, where the two always agreed.
101. **`--install`, `--install-hooks` and `--remove-hooks` refuse a host file that is not UTF-8**
    (owner ruling of 2026-12-10, #316 G9 D2 / D3). One sentence on both packages: `<path> is not
    UTF-8, so this refuses to touch it` (exit 1, the file untouched, no backup). Until this release
    a file holding `caf\xe9`, a UTF-16 file or an encoded surrogate died with a `UnicodeDecodeError`
    traceback.
102. **`--install` refuses `{"mcpServers": null}`** (owner ruling of 2026-12-10, #316 G9 D1):
    `<path> has a 'mcpServers' that is not an object; refusing to touch it`, as the npm package
    did and as `"hooks": null` already was. It was taken for no table: the entry was added and a
    backup taken.
103. **A host file holding only U+001C-U+001F or U+0085 is refused, not overwritten** (owner ruling
    of 2026-12-10, #316 G9 D5): only what both packages call whitespace makes a file empty, so it is
    `not valid JSON` (exit 1). It was taken for empty and replaced, the original kept only in the
    backup.
104. **A refusal of a host file with bare CR line ends names the real line and column** (owner
    ruling of 2026-12-10, #316 G9 D7): the bytes are read as they are, so `{\r"mcpServers": {\r,}\r}`
    is refused at `(line 1, column 19)`, as the npm package says; it said `(line 3, column 1)`.
105. **`--install-hooks` keeps a `null` in an event list of the user's** (owner ruling of
    2026-12-10, #316 G9 D9): `{"hooks": {"PreToolUse": [1, "x", null]}}` keeps all three; the
    `null` was dropped.
106. **A host file nested more than 988 levels deep is refused** (owner ruling of 2026-12-10, #316
    G9 D12): `<path> is nested too deeply (more than 988 levels), so this refuses to touch it` on
    both packages, for a file that is not valid JSON as well (it was `is not valid JSON` with the
    parser's line and column). 0.40 wrote a file up to a depth that hung on the interpreter and
    the shape and died with a `RecursionError` traceback past it, counting the top-level object
    as a level, from the command line: on Python 3.12 up to 988 levels, up to 992 where the
    nesting sat inside the bantamkit entry (`--install`) or under `hooks` (`--remove-hooks`); on
    3.13 and 3.14 up to 992 levels in every shape. Each of 989-992 is refused now. A direct call
    from deep in a caller's stack gets the file written or this refusal, never a
    `RecursionError` (on Python 3.11 see entry 110).
107. **A host directory that cannot be searched, and a parent that is a file, are refused**
    (owner ruling of 2026-12-10, #316 G9 D11 / D13): `cannot read <path>: [Errno 13] ...` and
    `cannot write <path>: [Errno 17] ...` (exit 1); both died with a `PermissionError` /
    `FileExistsError` traceback. The OS text after the colon is each package's own (D14).
108. **The report's `command:` line and an unknown host are spelled as the npm package spells
    them** (owner rulings of 2026-12-10, #316 G9 D15 and the quoting). A direct
    `install(...)` whose last argument ends in U+001C-U+001F or U+0085 keeps it on the line, one
    ending in U+FEFF loses it; an unknown host that is a string is quoted as given (`unknown host
    'it's'`, a raw NUL), not by `repr` (`"it's"`, `'\x00'`). A host that is not a string (`None`,
    `('a',)`, `b'cursor'`, `['cursor']`) is still spelled by `repr`, as 0.40 spelled it. The command
    line passes neither.
109. **`python -m bantamkit.mcpserver --install` from a virtual environment records the
    environment's interpreter** (owner: a bug, fixed before 1.0.0). It recorded the base
    interpreter the venv's `python` links to, which cannot import bantamkit, so the host's server
    failed to start (`No module named 'bantamkit'`). An entry written that way is NOT rewritten by
    a plain `--install <host>` after the upgrade: it refuses with `already has a bantamkit entry
    with different settings` and asks for `--force`, which replaces it (backup taken);
    `--install-hooks` replaces its own hook entries without `--force`. The `bantamkit-mcp` console
    script, and an interpreter outside a venv, record what they recorded.
110. **Nothing in the update or the install moves the interpreter's recursion limit** (#316 G9; the release driver's decision, which the owner may revisit). The Python package raised
    `sys.getrecursionlimit()` for the whole process while it installed or updated, which could
    leave a raised limit behind for a program calling it from two threads, and on Python 3.11
    could crash a thread with a small stack. Where a nesting meets the limit now, the answer is a
    refusal and never a traceback: `--update` leaves an update record nested 992-993 levels deep
    as it was (Python 3.12, 993 on the compiled build; it was rewritten) and refuses an index answer nested 990-991 levels
    deep as not JSON on Python 3.11 (it was read); deeper records and answers, which died with a
    `RecursionError` traceback, get the same answers. On Python 3.11 `--install`,
    `--install-hooks` and `--remove-hooks` refuse a host file nested 987-988 levels deep as nested
    too deeply (entry 106), where it died with a `RecursionError` traceback.
150. **The memory CLI calls itself `bantamkit-memory`** (#316; under the owner's 1.0.0
    definition of 2026-12-11 the old name was a packaging choice, not a difference the platform
    forces). Its help and usage line read `usage: bantamkit-memory [-h] …` (`usage: bantamkit-memory
    status [-h] …` under a command), where 0.40 printed `usage: python -m bantamkit.memory [-h] …`;
    a usage line long enough to wrap now wraps where the npm package's does (at `COLUMNS=80` the
    continuation lines are indented 24 columns, not 34). Before/after: `python -m bantamkit.memory -h`
    at `COLUMNS=80`. `python -m bantamkit.memory` still runs, and prints the new name. The answer is
    the npm package's.
151. **Every memory CLI error names `bantamkit-memory`** (#316). A usage error reads
    `bantamkit-memory status: error: argument --budget: must be >= 1` (`status --budget 0`), where
    0.40 printed `python -m bantamkit.memory status: error: …`, and a store the CLI cannot read
    reads `bantamkit-memory: memory store is unreadable: …` (`status` over a `facts/` at mode 000),
    where 0.40 printed `python -m bantamkit.memory: …`. Exit codes do not change. The answer is the
    npm package's.
152. **`lint` over budget suggests `bantamkit-memory compact`** (#316):
    `  try: bantamkit-memory compact --store <dir> --budget 100` (`lint --budget 100` over a
    258-byte index), where 0.40 printed `  try: python -m bantamkit.memory compact …`. The answer is
    the npm package's.
153. **`compact` says `restore one with: bantamkit-memory restore <name> --store <dir>`**
    (#316, J103-A1; `compact --budget 200` over the same store), where 0.40 printed
    `restore one with: python -m bantamkit.memory restore …`. The answer is the npm package's.
154. **The full-index warning names `bantamkit-memory compact`** (#316). In
    `bantamkit_status`, the status prompt and the footer a degraded server adds to a tool reply,
    the `index-budget-low` sentence ends `` archive or shorten facts with `bantamkit-memory
    compact`. `` (`--index-budget 51` after one 46-byte save), where 0.40 ended it
    `` … with `python -m bantamkit.memory compact`. ``. The command now exists in a Python install
    (*Added (Python)*). The answer is the npm package's.
155. **`hostinstall.install` refuses a command that is not a string or args that are not a list**
    (#316; the owner's ruling of 2026-12-10 that kept each package's own sentence is
    superseded by the 1.0.0 definition). It raises `TypeError: install takes the command as a
    string and its args as a list`, after the unknown-host check and before anything is read,
    written or run. Measured on 9f6d2e04 (not on the 0.40 source, whose hand-written `entry_for`
    began with the same `list(args)`; read, not run): `install("cursor", "/x", None)` raised `TypeError: 'NoneType' object
    is not iterable`, `install("cursor", "/x", "ab")` installed the args `["a", "b"]`,
    `install("cursor", "/x", ("a",))` installed `["a"]`, `install("cursor", None, [])` wrote
    `"command": null` (the report said `command: None`) and `install("claude", "/x", None)` ran
    `claude` (with no `claude` on PATH: refused as not on PATH). A list of args is installed as
    before. The sentence
    is new on both packages (*Changed (npm)*, entry 65).
156. **`memory_compact` and `memory_dream` name one restore command** (#316; the release
    driver's decision under the owner's 1.0.0 definition). In `tools/list` their descriptions say
    `` `bantamkit-memory restore <name>` on the store `` (`memory_compact`) and `` … on the profile
    store `` (`memory_dream`), where they named both commands: `` `bantamkit-memory restore <name>`
    (Node) or `python -m bantamkit.memory restore <name>` (Python) `` (`memory_compact`) and
    `` `bantamkit-memory restore <name>` or `python -m bantamkit.memory restore <name>` ``
    (`memory_dream`). `bantamkit-memory` is on `PATH` in a Python install now (*Added (Python)*).
    The two descriptions are 63 and 47 bytes shorter, and the `tools/list` answer line is 61,499
    bytes where it was 61,609 (measured through `bantamkit-mcp` on 9f6d2e04 and on this tree, in a
    scratch HOME). The npm package's descriptions moved
    the same way (*Changed (npm)*, entry 66).
157. **A checkpoint nested more than 512 levels is refused in one sentence** (#316, F11;
    the 1.0.0 definition closes J93-2's ruling that each side raised its own class). `status`,
    `clock_in`, `clock_out` and the plan answer `error: checkpoint is nested too deeply (more than
    512 levels), so this refuses to read it` before the file is parsed, and write nothing. Measured
    on ebd8ae65 (the branch base, not the 0.40 source; its `shiftwork.py` read with the same
    `json.loads`), with `x` nested beside a valid checkpoint: CPython 3.12 answered the schema's
    `checkpoint invalid: … ('x' was unexpected)` up to 9,996 levels and raised `RecursionError` at
    20,000; 3.11 raised `RecursionError` from 1,000; 3.13 raised it at 20,000; 3.14 read any depth
    and the schema refused (J93-RF; not re-measured here: no offline `rpds` wheel for 3.14). 512 levels are still read on every version. The sentence is new on both
    packages (*Changed (npm)*, entry 70).
158. **An update record nested more than 512 levels is unreadable** (#316, U7; was 9,997,
    U4 / entry 97). `update_status` and the session header answer `unreadable` for a record nested
    513 to 9,997 levels, which ebd8ae65 read on 3.12, 3.13 and 3.14 (3.11 read it only below about
    1,000). Node answers the same (*Changed (npm)*, entry 71).
159. **A package-index answer to `--update` nested more than 512 levels is refused as not JSON**
    (#316, U7 / D16): `the package index answered, but not with a version for
    bantamkit-mcp: the response is not JSON; nothing was changed.`, before the parse. On ebd8ae65 a
    pip report nested 513 to 9,997 levels deep was read (`0.41.0`) on the pure 3.12 build, refused
    as not JSON from about 9,995 levels on the compiled one (D16 as `docs/porting.md` records it,
    now closed: both builds answer the same) and from about 1,000 on 3.11, and parsed at any depth
    on 3.14 (a bare list 100,000 deep was `not a version`, not `not JSON`).
160. **An API key no HTTP header can carry is refused, and never quoted** (#316, L11).
    `OpenAICompatible.chat` raises `BantamError: invalid API key: it must be non-empty printable
    ASCII (tabs allowed) that does not end in a space or tab; nothing was sent` before the first
    attempt, for an empty key, a key ending in a space or a tab, and a key holding any other
    character outside printable ASCII. A key with an inner space or tab, or a leading space, is
    sent. The npm package refuses the same keys with the same sentence (*Changed (npm)*, entry 72).
161. **A MIME message whose header the parser cannot parse is refused in one sentence** (#316,
    J103-A4, J102-A U6 (c)). `extract` of a `.mht` / `.eml` whose `Content-Type` holds an empty
    RFC 2231 value (`charset*="utf-8''"`, `x*="utf-8''"`) or a parameter name ending `*` with
    nothing after it (`text/plain; charset*`) raises `DocumentReadError: <name> is a MIME message
    but one of its headers cannot be parsed, so this reader cannot read it`, chained to the
    parser's `IndexError`. On e02a96dd (the branch base; the 0.40 source read the message with the
    same `email.message_from_bytes(..., policy=email.policy.default)`, read, not run) the bare
    `IndexError: list index out of range` / `string index out of range` escaped `extract`. The npm
    package raises the same sentence (*Changed (npm)*, entry 73).
162. **A member named with a doubled or a trailing `/` finds its relationships as the npm package
    does** (#316, J103-A4, J102-A U6 (d); G8's `.rels` ruling of 2026-12-10, "Node", extended to
    one member-path rule). The `.rels` file of a part and the directory its relative targets
    resolve against are Node's `posix.join` / `dirname` / `basename`: a sheet stored as
    `xl//worksheets/sheet1.xml` reads `xl/worksheets/_rels/sheet1.xml.rels`, and one stored as
    `xl/worksheets/sheet1.xml/` reads the same file and resolves `../media/image1.png` to
    `xl/media/image1.png`, so its image is counted on the part (`omissions` gains the part's
    `media` entry). On e02a96dd the first read `xl//worksheets/_rels/sheet1.xml.rels` and the second
    `xl/worksheets/sheet1.xml/_rels/.rels` (`posixpath`), and neither counted the image on the part.
163. **An XML part declaring EUC-JP, GBK or Big5 is read** (#316, J102-A U1; the rest of
    G8 DX5, ruled "Node" on 2026-12-10). A workbook, sheet or document part whose declaration names
    a label the npm package reads as EUC-JP (`EUC-JP`, `x-euc-jp`, `cseucpkdfmtjapanese`), GBK
    (`GBK`, `gb2312`, `x-gbk`, `chinese`, `csgb2312`, `csiso58gb231280`, `iso-ir-58`) or Big5 (`Big5`,
    `big5-hkscs`, `cn-big5`, `csbig5`, `x-x-big5`) is decoded through `euc_jp`, `gb18030` or
    `cp950` before expat and read (`日本`, `中文`). On e02a96dd pyexpat raised `ValueError:
    multi-byte encodings are not supported` (or, for a name CPython has no codec for, refused it),
    which escaped `extract`. Where the CPython codec and the npm package's decoder read a byte
    sequence differently (15,418 sequences for EUC-JP, 229 for GBK, 15,510 for Big5, measured over
    every one- and two-byte sequence and the multi-byte rows) the two packages still differ; that
    table is not part of this change.
164. **`walk_sources` over a root holding a NUL is an empty walk** (#316, J103-A4, J102-A U3; G8's
    NUL ruling of 2026-12-10, "Node", extended from `repo_map` to a direct call). On e02a96dd
    `walk_sources("a/\x00b")` raised `ValueError: scandir: embedded null character in path`;
    `repo_map` over the same root already answered an empty map.
165. **`--install` from a virtual environment replaces the entry an older release wrote there,
    without `--force`** (#316). Until J97-L (row 109) `python -m bantamkit.mcpserver
    --install <host>` from a venv recorded the base interpreter the venv's `python` links to. A host
    file holding exactly that entry (the base interpreter, `-m bantamkit.mcpserver`) is now replaced
    by a plain `--install`, which adds the line `  upgrade: replaced the entry an older bantamkit
    wrote here, which ran <base interpreter>` (and takes the backup as before). On 2d1ad9e4 it
    refused with `already has a bantamkit entry with different settings … re-run with --force`
    (exit 1), measured from a real scratch venv. Any other entry, the same base interpreter with
    other args included, is still refused, and so is that very entry when the base interpreter can
    import bantamkit itself: a `pip install --user bantamkit` run outside the venv writes
    exactly those bytes and they work, so one bounded probe of that interpreter (`-E`, the user's
    and its own site-packages, 5 s; no answer counts as "can") decides whether the entry is stale.
    `--force` over the stale entry replaces it as before and prints the same `upgrade:` line.
    Hook entries needed nothing: their command always names
    `bantamkit` and ends in ` --hook`, so `--install-hooks` already replaced them (measured: seven
    entries, not eight).
166. **A final release orders above its pre-releases** (#316; PEP 440 and semver). The
    update check, `--update` and `--install`'s kept-install guard compare `aN` < `bN` < `rcN` < the
    release, in PyPI's (`1.0.0rc1`) and npm's (`1.0.0-rc.1`) spelling, and the two spellings of one
    pre-release are equal; `rc10` is above `rc9`. On 2d1ad9e4 `compare_versions("0.31.0",
    "0.31.0rc1")` was `-1` (now `1`), `compare_versions("1.0.0-rc.1", "1.0.0")` `1` (now `-1`),
    `compare_versions("1.0.0rc9", "1.0.0rc10")` `1` (now `-1`), so a 0.36.0 user with `0.36.0rc1`
    in the update record was told an update is `available` (now `ahead`).
167. **Every JSON a host, a model or a tool pack hands in is read to 512 levels and no deeper**
    (#316, J103-AR M6; the limit and the sentence family of entry 157). Past 512 levels
    nothing is parsed, and the answer is the same on the npm package:
    - an MCP frame is answered `-32700 Parse error` (CPython 3.12 read it to about 9,990 levels and
      then the server died with `RecursionError`, so every later frame went unanswered);
    - a tool argument spelled as a JSON string stays that string, and the argument check names it
      a string (it was unwrapped to the interpreter's limit);
    - `chat()` raises `BantamError: chat response is nested too deeply (more than 512 levels), so
      this refuses to read it` (it read to the limit and then raised `RecursionError`);
    - `extract_json` raises `ValueError: output is nested too deeply (more than 512 levels), so
      this refuses to read it`, and `schema_error` answers `output was not parseable JSON: ` and
      that sentence;
    - a `--mcp-report` host-log line or event line is counted unparsable (entry 99), from 513
      levels where it was from the interpreter's limit;
    - a shiftwork ledger line is skipped like a line that is not JSON, so a brief line nested
      past 512 is no brief (`briefed: false`) and a deep line no longer raises out of
      `clock_out`;
    - a tool asset (`tools/*.json`) is refused, so a `shiftwork_clock_out` manifest nested past
      512 gives clock-out's refusal `cannot clock out: the shiftwork_clock_out tool asset cannot be
      read as the accounting line's shape, so it allows no accounting line` where 100,000 levels
      raised `RecursionError` out of `clock_out` (driver decision).
    Measured on c9255c8a over 12,144 calls (depths 1-20,000, cold and warm): 1,401 answers
    differed between the two packages; none does now.
168. **Every encoding an XML part declares has one answer, and none escapes `extract`** (#316, J103-AR M3; driver decisions the owner may overturn). An `.xlsx` / `.docx` part whose
    declaration names an encoding the reader does not read is refused as `<file> is a zip but its
    <member> declares the encoding <label>, which this reader does not read` (an optional
    relationships or styles part is skipped, as a broken one is); `ValueError: multi-byte
    encodings are not supported`, `LookupError: unknown encoding: <label>`, `UnicodeError` and the
    rest no longer escape. Which names are read no longer depends on the CPython version (3.13 and
    3.14 know names 3.12 does not): the frozen 3.12 registry names the codec, and
    - GB18030 and every EUC-KR label (`euc-kr`, `korean`, `ks_c_5601-1987`, `windows-949`, ...)
      are read as the npm package reads them (`gb18030` / `euc_kr`; G8 DX5's routing);
    - UTF-8 under any of CPython's names (`utf8`, `u8`, `utf_8`, `cp65001`, `utf-8-sig`, ...) is
      UTF-8 (it was read one byte at a time, so `é` was not well-formed);
    - a single-byte codec expat accepts (`koi8_r`, `mac_roman`, `cp437`, ...) is read through
      its map as before;
    - every other name is refused: a multi-byte codec (`cp932`, `utf-32`, `utf16`, ...), a
      stateful or transform codec (`iso-2022-jp`, `hz`, `unicode_escape`, `charmap`, ...; these
      were read through a one-call map of the 256 bytes), a map expat rejects (the EBCDIC pages,
      `cp864`, `mac_arabic`, `mac_farsi`; "not well-formed XML" before), `utf-7`, `mbcs`/`oem`
      and a name no codec answers to.
    Measured on c9255c8a over 2,004 workbooks (668 labels, three bodies): the two packages
    answered 1,301 differently and 645 answers escaped `extract` here; none does now.
169. **`repo_map` refuses an ill-typed option in one sentence** (#316, J103-AR m4; a
    driver decision the owner may overturn). A `budget`, `damping`, `iterations` or `per_file`
    that is not a number is `TypeError: <name> must be a number; got '3'` (`a list`, `a
    mapping`); a NaN or infinite `iterations` and a NaN `per_file` are `<name> must be an integer;
    got NaN`; a `damping` that leaves a rank NaN or infinite (NaN, the infinities, `1e300`) is
    `damping must keep every rank finite; got <value>`. Each is raised where v0.40.0 raised
    whatever operator first met the value (`'>' not supported between instances of 'int' and
    'str'`, `can't multiply sequence by non-int of type 'float'`, `ValueError: cannot convert
    float NaN to integer`), so a tree with nothing to rank still answers. An integral float
    (`iterations=2.0`, `per_file=2.0`) is the whole count, where it raised `'float' object cannot
    be interpreted as an integer`: the npm package cannot tell `2.0` from `2`. Measured over A4's
    703 calls: 80 answered differently (83 counted then; 3 were the sweep writing `-Infinity` as
    `null`); none does now.

Entries 180-193 land the owner's ruling R5 of 2026-12-11 (#316): the Python package reads
and writes fact files with the fact-file codec alone, as the npm package does, and no longer falls
back to PyYAML where the codec refuses. Each new answer is the npm package's (a Python-only value
in entries 189-193 has no npm counterpart; the answer is the codec's). A store holding one of the
files below still serves recall and save: the file is skipped and named, and a save lands (#120).
To keep such a fact readable, rewrite its frontmatter in the plain form each entry shows.

180. **A fact file holding a YAML anchor, alias or merge key is skipped, not read.**
    `description: &a anchored subject` (and `x: &a [p]` / `y: *a`, `<<: *b`) was read in 0.40;
    `recall` now skips the file with `malformed fact file <name>.md: "&" starts an anchor — YAML
    this codec does not implement, so it is refused rather than read as plain text: "&a anchored
    subject"`, a save lands and names it in `skipped`, and `list_facts` (`bantamkit list`) raises
    that sentence. Rewrite: write the value out each time (`description: anchored subject`).
181. **A fact file holding a YAML tag is skipped, not read.** `description: !!str tagged
    subject` was read as `tagged subject`; it is now skipped with `"!" starts a tag — YAML this
    codec does not implement, ...`. Rewrite: drop the tag (`description: tagged subject`; quote a
    value that would read as another type, `'5'`). `!!set` is refused the same way since entry 200.
182. **A fact file holding a flow mapping is skipped, not read.** `metadata: {type: user}` was
    read as a mapping; it is now skipped with `"{" starts a flow mapping — YAML this codec does
    not implement, ...`, and so is a flow sequence holding a nested collection (`[[a]]`).
    Rewrite: a block mapping, `metadata:` / `  type: user`.
183. **A frontmatter line that is not a plain `key:` entry is skipped, not read.** A quoted key,
    `'True': x`, was read as the key `True`; the file is now skipped with `frontmatter line is not
    a plain "key:" mapping entry: "'True': x"`. Rewrite: an unquoted key (`flag: x`).
184. **A block sequence inside a nested mapping is skipped, not read.** `metadata:` / `  tags:` /
    `  - a` was read; the file is now skipped with `frontmatter line is not a plain "key:" mapping
    entry: "  - a"`. Rewrite: a flow sequence, `  tags: [a, b]`.
185. **A malformed frontmatter is named in the codec's sentence.** `description: b: c` was skipped
    as `mapping values are not allowed here` with PyYAML's line, column and caret lines; it is now
    `a plain scalar containing ": " is not readable YAML — PyYAML rejects it too: "b: c"`, and an
    unclosed `[1` is `a flow sequence that continues past its line is outside this codec's
    language: "[1"`. Which files are skipped does not change.
186. **The session-start hook no longer mirrors a native memory file of entries 180-184.** A
    Claude Code memory file whose frontmatter only PyYAML read (a flow mapping, a block sequence
    indented under its key) was mirrored into the project store; it is now skipped as
    `frontmatter`, and nothing is printed or written for it.
187. **The hot index skips such a native fact.** A native fact with `metadata: {type: user}` was
    indexed; `skipped` now names it (`flow.md`) and its neighbours are indexed as before.
188. **A key YAML reads as another type is kept as its text.** In 0.40's PyYAML read `on:` was the
    key `True`; the store dropped it then and drops it now (recall, save and the written file are
    unchanged); `load_frontmatter("on: yes")` was `{True: True}` and is now `{"on": True}`.
189. **A fact holding the same list or mapping twice is refused, not written with an alias.** An
    `extra` of `{"a": shared, "b": shared}` was written `a: &id001` / `b: *id001`; the save now
    raises `YamlEmitError: cannot emit b: the same collection appears twice in one document, which
    PyYAML writes as an anchor and an alias`. Rewrite: pass a copy (`list(shared)`).
190. **An integer key, or a digit-string key after another key, is refused.** `{"m": {1: "x"}}`
    and `{"m": {"b": "y", "1": "x"}}` were written; they now raise `cannot emit key 1 under m: an
    array-index key is listed first by Object.entries, so the mapping no longer holds its own
    order`. Rewrite: a key that is not a digit string, or the digit key first.
191. **A set, tuple or bytes value is refused.** These were written `!!set`, as a list and
    `!!binary`; they now raise `cannot emit object for key <key>`. Rewrite: a list (`sorted(s)`,
    `list(t)`) or a string.
192. **An `IntEnum` value is refused in the codec's sentence.** It raised PyYAML's
    `RepresenterError: ('cannot represent an object', <E.A: 1>)`; it now raises `YamlEmitError:
    cannot emit number for key e`. Rewrite: `int(e)`.
193. **A subclass of `str` is written, and a date given twice is written twice.** A `str`
    subclass raised `RepresenterError`; it is now written as its text (`s: x`). The same `date`
    object under two keys was written `a: &id001 2026-01-02` / `b: *id001`; it is now written in
    full under each key.

Entries 194-197 land the same ruling for the grants config, and J102-A F19 (#316): the
Python package reads `config.yaml` with the reader compiled from the npm package's
(`runtime-ts/src/memory/grantconfig.ts`), not with PyYAML, and refuses a store pin naming another
account's home as the npm package does. Each new answer is the npm package's. A config that is
refused stops the MCP server at start (`invalid memory config <path>: <reason>`), as the npm
package's did; the prompt hook then injects no recall and says so only in the hook log. To keep a grant,
write `config.yaml` as one root `extra_stores:` key holding a block list (`- ../shared`) or a
one-line flow list (`[../shared, ../other]`) of plain or quoted paths.

194. **A grants config written with YAML the reader does not implement is refused, not granted.**
    `extra_stores: &a [g]` granted `<config dir>/g` in 0.40; it is now `invalid memory config
    <path>: extra_stores must be a list of paths`, and so is an aliased or tagged list (`*x`,
    `!!seq [g]`). A merge key, a `!!map` root and a document on the `---` line are `a tag, an
    anchor, an alias or a second document is outside this reader`; a `%YAML` or `%TAG` directive,
    a flow mapping document and a quoted or explicit key are `expected a mapping`; a flow mapping
    under another key (`a flow mapping is outside this
    reader`), a flow sequence over lines and a comment touching `]` (`an unterminated flow
    sequence`), a document end `...`, a nested mapping and a folded item (`line <n> is not a root
    "key: value" mapping entry`), a BOM, a trailing comma, and an item on the line after its `-`.
    An anchored or tagged item is read as its text (`- &x g`: `granted store does not exist:
    <dir>/&x g`), and so is an escape (`"\x67"` is `x67`). Rewrite: the plain form above.
195. **A refused grants config names the reader's reason, not PyYAML's.** `extra_stores:
    [unclosed` was `invalid memory config <path>: while parsing a flow sequence` with PyYAML's
    marks; it is now `invalid memory config <path>: an unterminated flow sequence`. A second
    document, a block scalar, a list as a key, an empty flow item and a nested sequence are refused
    in the reader's words; `"g\t"`, `"a\0b"`, `- !!str 3`, `- - g` and `- !!binary Zw==` name
    the path the reader read (`gt`, `a0b`, `!!str 3`, `- g`, `!!binary Zw==`); a raw NUL in a
    path is `extra_stores must be a list of paths` (was `unacceptable character #x0000`).
196. **A grants config holding a value PyYAML could not construct is read.** `k: 2001-02-30`,
    `2001-02-30: x`, `k: 2001-02-03 25:00:00` and a 5,000-digit int beside `extra_stores: [g]`
    raised `ValueError` in 0.40 (1.0.0's branch refused them with that reason); `g` is now
    granted. `extra_stores: [2001-02-30]` is `extra_stores must be a list of paths`. A flow
    sequence nested 1,000 deep raised `RecursionError` in 0.40; it is now `a nested sequence is
    outside this reader`, at any depth, in linear time.
197. **A store pin naming another account's home is refused.** `BANTAMKIT_MEMORY_DIR=~root/mem`
    resolved through passwd to `/var/root/mem` in 0.40 (then `Permission denied`), and `~root`
    bound `/var/root`; both now raise `RuntimeError: Could not determine home directory.`, the
    error an unknown user (`~nobody-here/mem`) always raised. `~` and `~<you>` are unchanged.
    Rewrite: the absolute path, `/var/root/mem`.

Entries 198 and 199 move two store answers to the npm package's (#316; J102-C row 12,
J102-A F5).

198. **`VALID_TYPES` is a sorted tuple.** `bantamkit.memory.store.VALID_TYPES` was a `set`, so
    iterating it gave an order that moved with `PYTHONHASHSEED` (`reference, feedback, user,
    project` under seed 0); it is now `('feedback', 'project', 'reference', 'user')`, the npm
    package's order. Membership, `len` and `sorted()` are unchanged; `.add()` and the set operators
    now fail. Rewrite: `set(VALID_TYPES)` where you need a set.
199. **A fact file whose `name` is a list or a mapping is malformed.** `name:\n- a\n- b` was read
    and printed as `['a', 'b']` (the index line `- [[['a', 'b']]] (project) — d`, and `lint` asked
    to rename the file to `['a', 'b'].md`); it is now `malformed fact file seq.md: name is not a
    scalar`, raised where any malformed fact file is (`list_facts`, `lint`, `compact`, `recall`)
    and reported as a skipped file where one is (`save`, the hot index, the recall tool). A mapping (`name:\n  a: 1`, printed `{'a': 1}`) and an empty list
    are refused the same way; a scalar `name` (`7`, `true`, a date) is still read. Rewrite: a text
    `name`.

Entry 200 moves the last fact-file answer PyYAML gave to the npm package's (#316; J102-A
U4, owner ruling Q4).

200. **A fact file holding a `!!set` value is skipped, not read.** `description: !!set {a}` was
    read and printed as `{'a'}`, an extra key holding one was read, `keywords: !!set {a}` was
    refused by the store's own check, and `links: !!set {a}` raised `TypeError: 'set' object is
    not iterable` out of `recall`, `save` and `index_text`, so a save did not land (a regression
    since 0.40, now closed). The file is now refused as every tag is (entry 181): `malformed fact
    file <name>.md: "!" starts a tag — YAML this codec does not implement, so it is refused rather
    than read as plain text: "!!set {a}"`; `recall` raises it, a save lands and names the file in
    `skipped`, the hot index and the session-start mirror skip it. No fact file is read with
    PyYAML any more. Rewrite: a list (`links: [a]`) or a text value.

Entries 201-202 close a round trip the fact codec left open: it wrote shapes it then refused on
read, on both runtimes (#316; driver decision 2026-12-11: a saved fact that cannot be read
is data loss). No file that read before reads differently.

201. **A fact whose description, link or keyword ends in `---` reads back.** The value is written
    on a line of its own (`description: a subject---`), and the reader took that line's end for the
    closing fence, so a save of description `a subject---` left a file every later read refused
    (`malformed fact file <name>.md: 'type'`), and a link or keyword `link---` read back as `link`.
    The closing fence is now a line that is `---` alone; a file with no such line splits as before,
    and so does a hand-written file whose frontmatter line ENDS in `---` before body text when
    only the old split reads it.
202. **A hand-written frontmatter key holding nested lists and mappings reads back after a
    rewrite.** A save that updates a fact rewrites its hand-written keys (`metadata:`,
    `history:`, ...) as PyYAML writes them, and the reader refused most of what came out: a block
    list under a nested key (`metadata:\n  tags: [a, b]` is rewritten `  tags:\n  - a\n  - b`), a
    mapping two levels down, a list or mapping inside a list, a nested multi-line or wrapped
    scalar, a key outside `[A-Za-z_][A-Za-z0-9_-]*` (`'on':`, `a b:`, `ключ:`, `-x:`, `? <long key>`).
    So the updated fact dropped out of the store (`malformed fact file ...: frontmatter line is not
    a plain "key:" mapping entry`). Each now reads as PyYAML reads it; the session-start mirror and
    the hot index read a native memory file holding one too (it was skipped as `frontmatter`). Still
    refused, by name: `{}` (owner ruling #120), a key that is an array index (`'7':`), and a list or
    mapping inside a key the store owns (`links`, `description`, ...).
203. **A refused grants config is said to the user** (owner ruling 2026-12-12). When
    `.bantamkit/config.yaml` beside the project store is refused (`extra_stores` not a list of
    paths, a grant that is not a directory, YAML outside the reader, ...), the server still refuses
    to start, but the hooks were silent: the session-start hook injected its index and said
    nothing, and a prompt got no recall and no word why; only `~/.bantamkit/hooks/hook-log.jsonl`
    held the reason. Now the session-start hook, and a prompt in a session that has not been told,
    return one Claude Code `systemMessage` (shown to the user, never put into the model's context):
    `bantamkit refuses this project's memory grants config, so the MCP server cannot start with it
    and prompts get no recalled memory until it is fixed: invalid memory config <path>: <reason>`.
    The prompt still gets no recalled memory (a refused config is never read as "no grants"), and
    its log record is `{"action": "grants-refused", "refusal": ..., "shown": ...}` instead of an
    `error` record. `bantamkit_status` (tool and prompt) reports a config refused since the server
    started as a problem in the same sentence; the per-call footer does not read the config.
204. **A fact file whose `description` or `type` is a list or a mapping is malformed, and so is one
    whose `links` is a number or `true`**. `description:\n- a\n- b` was read and printed
    as `['a', 'b']` (a mapping as `{'a': 'b'}`) in the index line, recall and lookup, where the npm
    package printed `a,b` and `[object Object]`; `type: [project]` (or a metadata `type` holding a
    list) was refused by `lint` here and passed by the npm package's. `links: 5` made `list_facts`,
    `lint`, `recall`, `index_text` and `save` raise `TypeError: 'int' object is not iterable` (the
    memory CLI died with a traceback), against #120's "one unreadable file costs that file, not the
    save". Each is now `malformed fact file <file>: description is not a scalar` (`type is not a
    scalar`, `links is not a list`), raised where any malformed fact file is and reported as a
    skipped file where one is (`save`, the hot index, the recall tool), as entry 199 does for `name`.
    A `status`, `outcome`, `created` or `last_recalled` holding a list reads as before.
205. **A fact is not written when its frontmatter would not read back**. A save (or
    `fact_text`) refuses, in the writer's sentence, an empty mapping anywhere in a hand-written key
    (`cannot emit top: an empty mapping is written as {}, which does not read back`), a list or
    mapping inside a key the store owns (`cannot emit links[0]: a list or mapping inside a key the
    store owns does not read back`; `description`, `type`, `keywords` alike), and a root key that is
    an array index (`cannot emit key 7: an array-index key is listed first by Object.entries, so the
    mapping no longer holds its own order`). Each was written, and every later read refused the
    file (entry 202's "still refused"), so the fact dropped out of the store. `[]` is still written.
206. **Reply-native is sent beside a refused grants config's notice**. With
    `BANTAMKIT_REPLY_NATIVE=on`, a prompt not in English under a refused grants config printed the
    notice only (or nothing, once shown): the reply-native instruction was recorded in the session
    ledger as sent and never printed, so no later prompt of the session sent it either, even after
    the config was fixed. It is now in `hookSpecificOutput.additionalContext` beside the
    `systemMessage`. Recalled memory is still withheld.
207. **The grants config reader refuses what it misread**. A double-quoted escape other
    than `\\`, `\"`, `\/` and a backslash before a blank (`"a\tb"`, `"\x41"`, `"\u0041"`, `"\0"`, `"\n"`)
    is refused (`a double-quoted escape other than \\, \", \/ and a backslash before a blank is
    outside this reader`); it was kept as written, so `"../a\tb"` granted a directory named with a
    backslash and a `t`, where 0.40 (PyYAML) read a tab. An anchor, alias or tag opening a value or
    item (`- &a ../g`, `- *a`, `- !!str ../g`, `base: &x a`) is refused (`a tag, an anchor, an alias or
    a second document is outside this reader`), a nested item (`- - ../g`) is refused (`a nested
    sequence is outside this reader`), and a `-` followed by a no-break space is no item (`line <n>
    is not a root "key: value" mapping entry`); each was read as a path spelled with those
    characters. A grant is never read that the document did not spell.
208. **`bantamkit.memory.parse_fact`, `read_store` and `compare_stores` read a fact file as the
    store does**: split at the closing `---` line (`split_fact_text`) and read by the
    package's own codec, not `str.split` and PyYAML. A description ending in `---` that the store
    saved now reads (it was refused, `no 'type' at the top level`), a link `x---` no longer turns the
    body into `---\n\nb`, and a file the store refuses (an anchor, a tag) is refused as malformed
    (it was read).
220. **`experiment.rank` raises a subclass of the builtin `KeyError` / `TypeError`** (#316 G11,
    J103-D2: `bantamkit.experiment` is compiled from `runtime-ts/src/experiment.ts`). Its answers
    are 0.40's: `rank([{"id": "a", "sha": "x"}, ...], "minimize")` raises `KeyError('score')`, an
    entry without `id` `KeyError('id')`, a list entry `TypeError('list indices must be integers or
    slices, not str')`, a `None` entry `TypeError("'NoneType' object is not subscriptable")`, a
    `str` id tied with an `int` id `TypeError("'<' not supported between instances of 'int' and
    'str'")`, and int ids sort as numbers. Same `str()`, `repr()`, `args` and class name, and
    `except KeyError` / `except TypeError` still catch them; only `type(e) is KeyError` (or
    `TypeError`), true in 0.40, is now false: the class is a subclass that also carries the npm
    package's Error face (`name`, `message`). It pickles as the builtin, as 0.40's did:
`pickle.loads(pickle.dumps(e))` is a `KeyError` / `TypeError` with the same `args`.
    The npm package now gives the same answers (*Changed (npm)*, entry 90).
221. **`bantamkit.assets`'s `AssetNotFound`, and `load_tool`'s `KeyError` / `TypeError`, are
    classes of the generated module** (#316 G11, J103-D3: `bantamkit.assets` is compiled from
    `runtime-ts/src/assets.ts`). Every loader returns the value 0.40 returned and raises the error
    0.40 raised, with the same `str()`, `repr()`, `args` and class name (measured over the shipped
    pack, J99-1's loader pack, 300 JSON bodies and 500 `BANTAMKIT_ASSETS` spellings); `assets_root()`
    is still a `pathlib.Path`, a malformed JSON asset still raises `json.JSONDecodeError` and a
    non-UTF-8 one `UnicodeDecodeError`. Only the class hierarchy moved: `AssetNotFound` is now
    `bantamkit._generated.assets.AssetNotFound` (still a `BantamError`, still importable from
    `bantamkit.assets`), and `load_tool`'s `KeyError('name')` / `TypeError(...)` over a manifest
    without a key or not an object is a subclass of the builtin class (`except KeyError` still
    catches it; `type(e) is KeyError` is now false); it pickles as the builtin, as 0.40's did
    (J103-DX: a `KeyError` / `TypeError` with the same `args`). The npm package now gives the same
    answers (*Changed (npm)*, entries 91-93).
222. **A pack contract outside the reader's subset is refused** — a breaking change for a contract
    (`BANTAMKIT_ASSETS=<pack>`, `contracts/<name>.yaml`) written in YAML the shipped contract does
    not use (#316 G11 C1, J103-D4: `load_contract` reads the contract with the subset reader
    compiled from `runtime-ts/src/contractdoc.ts`, as the npm package reads it; `bantamkit.contract`
    no longer calls `yaml.safe_load`). What `yaml.safe_load` read and the reader does not now raises
    `bantamkit.contract.ContractParseError` (a `BantamError`) naming the line: the shipped contract
    plus `extra: |` and an indented `a block` read `extra` as `"a block\n"` and now raises
    `line 91 opens a block scalar or an empty value, which is outside this reader`; a contract led
    by a UTF-8 BOM read and now raises `line 1 is not a root "key: value" entry, which is outside
    this reader`; `extra: 5` read `5` and now raises `line 91 is a plain scalar resolving to
    tag:yaml.org,2002:int, and every contract value is a string; that is outside this reader`. The
    same for `---` / `...` markers, folded scalars, single quotes, flow collections, anchors and
    aliases, quoted keys, a value over two lines, `~` / `yes` / a date, and `extra: #x` (YAML's
    `None`). The subset, shape by shape, is in `docs/porting.md` (*J103-D4*).
223. **A malformed pack contract raises `ContractParseError` with one line** (#316 G11 C2, C3). It raised PyYAML's `ScannerError` / `ParserError` / `ComposerError` with a
    multi-line sentence; `extra: "\q"` raised `while scanning a double-quoted scalar ... found
    unknown escape character 'q' ...` and now raises `ContractParseError: line 91 has an unknown
    escape \q, which is outside this reader`; `extra: a: b` raised `mapping values are not allowed
    here ...` and now raises `line 91 has ': ' or a final ':' inside a plain value, which is outside
    this reader`; `extra:<TAB>"v"` raised `found character '\t' that cannot start any token ...`
    and now raises `line 91 has a tab outside a double-quoted value or a comment, which is outside
    this reader`. `except yaml.YAMLError` no longer catches a contract refusal; `except
    BantamError` does.
224. **A contract key is its text, and a contract value breaks a line only at `\n`** (#316 G11 C4). `yes: "a yes key"` read the key `True` and now reads the key `"yes"` (`1:`, `null:`,
    `on:` the same: the key is the string written); `extra: "a<U+0085>b"` read `"a b"` (PyYAML
    folded U+0085 to a space) and now reads `"a\x85b"`.
225. **An empty or comment-only contract names the missing keys, and a contract that is not a
    mapping is refused** (#316 G11 C5). An empty file, or one holding only comments, raised
    `TypeError: argument of type 'NoneType' is not iterable` and now raises `BantamError: contract
    'default' missing key(s): schema_instruction, schema_retry, ...`; `- a` / `- b` raised that
    `BantamError` and now raises `ContractParseError: line 1 is not a root "key: value" entry,
    which is outside this reader`. `bantamkit.contract.ContractParseError` is a new public name
    (npm's `ContractParseError`, the same class on both runtimes), and the `missing key(s)`
    `BantamError` is now raised by the generated module: a subclass of `BantamError` carrying the
    npm package's Error face (`except BantamError` catches it as before; `type(e) is BantamError`
    is now false). The npm package gives the same answers (*Changed (npm)*, entries 94 and 95).
226. **A contract template holds `{name}` fields only, and a template it cannot fill raises one
    `BantamError` naming it** (#316 G11 C6, J103-D5: the renderers are compiled from
    `runtime-ts/src/contractrender.ts`, as the npm package renders; `bantamkit.contract` no longer
    calls `str.format`). A pack template (`BANTAMKIT_ASSETS=<pack>`) that `str.format` filled with
    a conversion, a format spec, an index or an attribute is refused: `parse_error: "got
    {detail!r}"` rendered `got 'D'` and now raises `BantamError: contract template 'parse_error'
    wants field 'detail!r'`; `{detail:>12}` rendered `got            D`, `{detail[0]}` `got D`
    (both now `wants field ...`). What raised a builtin error raises that one sentence: `{nope}`
    (`KeyError: 'nope'`), `{0}` and `{}` (`IndexError: Replacement index 0 out of range ...`),
    `{detail.x}` (`AttributeError`) now raise `contract template 'parse_error' wants field '<the
    text between the braces>'`; a lone `}` (`ValueError: Single '}' encountered in format string`)
    now `contract template 'parse_error' has an unmatched '}'`, a lone `{` `... has an unmatched
    '{'`. `{{` and `}}` are a brace, as before; a value is never re-read for braces. The shipped
    contract renders every sentence as before. The `BantamError` is the generated module's
    subclass (`except BantamError` catches it; `type(e) is BantamError` is false). A breaking
    change for a pack template outside `{name}`.
227. **A renderer asked for a contract key the contract does not hold raises `BantamError:
    contract missing key: <key>`** (#316 G11 C8; the npm package's sentence). It raised
    `KeyError`: `document_page(..., next_key="nope")` raised `KeyError: 'nope'` and now raises
    `BantamError: contract missing key: nope`; a pack contract without
    `bantamkit_read_unknown_part` the same. Every other answer of the renderers is as before,
    the record errors included (`document_manifest` over an omission without `size` still raises
    `KeyError: 'size'`).
228. **A caller schema the schema check refuses raises `PyJsonSchemaUnsupported` with the npm
    package's sentence, not `jsonschema.SchemaError`** (#316 G11 F18, J103-D6: `schema_error`,
    `extract_json` and the schema check are compiled from `runtime-ts/src/contract.ts` and
    `schemacheck.ts`; the engine is still `jsonschema`). The refusal bit is unchanged; the class and
    the words moved. `schema_error('{"a": 1}', {"required": "a"})` raised `SchemaError: 'a' is not
    of type 'array'` followed by the metaschema path, and now raises `PyJsonSchemaUnsupported:
    jsonschema seam: the schema: required must be an array, got str`; a pattern `re` cannot compile
    (`{"pattern": "("}`) raised `SchemaError: '(' is not a 'regex'` and now `... jsonschema seam:
    pattern "(" is not a regular expression: missing ), unterminated subpattern`. What raised a
    builtin error raises that class too: a schema that is neither an object nor a boolean (`3`,
    `null`: `TypeError: argument of type 'int' is not iterable`) now `jsonschema seam: the schema
    must be an object or a boolean, got int`; a `$schema` that is not a string (`3`:
    `AttributeError: 'int' object has no attribute 'decode'`) now `jsonschema seam: $schema must be
    a string, got int` (`null`, which was read as no `$schema`, `got null`); a repetition past
    `re`'s bound (`a{4294967296}`: `OverflowError: the repetition number is too large`) now
    `jsonschema seam: OverflowError: the repetition number is too large`. `validate_json` records
    the class `PyJsonSchemaUnsupported` in the event log where it recorded `SchemaError`. A breaking
    change for `except jsonschema.SchemaError` around `schema_error`; `PyJsonSchemaUnsupported`
    (`bantamkit.contract.PyJsonSchemaUnsupported`) is an `Exception`, not a `ValueError`. A schema only `jsonschema`'s metaschema refuses
    (`{"title": 3}`, `{"prefixItems": []}`) still raised `SchemaError`; since J103-DX it is refused
    the same way (entry 230).
229. **A refusal quoting a schema value spells a non-ASCII character as itself** (#316 G11; the npm package's sentence). `schema_error("true", {"$ref": "é"})` answered `the
    reference "\u00e9" cannot be resolved: ...` and now `the reference "é" cannot be resolved:
    ...`; the same for the draft-3 `$schema`, a pointer to nowhere and an unknown anchor.
230. **A caller schema only `jsonschema`'s metaschema refused raises `PyJsonSchemaUnsupported` with
    the npm package's sentence** (#316 G11, J103-DX, review finding F4 (ii); the generated schema
    check now types the annotation and content keywords, `prefixItems` and `dependentRequired` as
    the metaschemas do). `schema_error('{"a": 1}', {"title": 3})` raised `SchemaError: 3 is not of
    type 'string'` followed by the metaschema path, and now raises `PyJsonSchemaUnsupported:
    jsonschema seam: the schema: title must be a string, got int`; `{"prefixItems": []}` now `...
    the schema: prefixItems must be a non-empty array`; `{"dependentRequired": {"a": ["b",
    "b"]}}` now `... the schema: dependentRequired/a must have unique items, got 'b' twice`; the
    same for `description`, `$comment`, `examples`, `readOnly`, `writeOnly`, `deprecated`,
    `contentMediaType`, `contentEncoding`, `contentSchema`, `$vocabulary` and `$recursiveAnchor`,
    each from the first dialect that types it, at any depth (`{"if": {"title": 3}}` names `if:
    title`). A schema that was already refused for another keyword is refused for the FIRST
    keyword in its order the check refuses: `{"title": 3, "minLength": -1}` said `minLength must
    be a non-negative integer, got -1` and now says `title must be a string, got int`. The refusal
    bit is unchanged on Python; `shift work`'s accounting schema check is unchanged (it refused
    these already). A breaking change for `except jsonschema.SchemaError` around `schema_error`.
231. **A draft-4 schema's lazy `$ref` that is not a string, or `patternProperties` key `re`
    refuses, raises `PyJsonSchemaUnsupported` with the npm package's sentence** (#316 G11, J103-DX,
    review finding F4 (iii)). Draft 4's metaschema types neither, so both reach the engine only
    when an instance does. `schema_error('{"a": 1}', {"$schema": ".../draft-04/schema#", "$ref":
    3})` raised `AttributeError: 'int' object has no attribute 'startswith'` out of `referencing`,
    and now raises `PyJsonSchemaUnsupported: jsonschema seam: $ref must be a string, got int`
    (`null`, `float`, `bool`, `list`, `dict` likewise); `{"patternProperties": {"[a-": {}}}` under
    draft 4 met by a property raised `re.error: unterminated character set at position 0`, and now
    raises `PyJsonSchemaUnsupported: jsonschema seam: pattern "[a-" is not a regular expression:
    unterminated character set`. A `$ref` no instance reaches and a key no property meets still
    answer as before.
232. **A `$ref` cycle is answered, not raised** (#316 G11, J103-DX, review finding F4 (iv)).
    `schema_error("null", {"$ref": "#"})` (any `$ref` that leads back to a schema applied to the
    same value, under every dialect) raised `RecursionError: maximum recursion depth exceeded` and
    now returns `the schema refers back to itself without moving into the output (a $ref cycle such as {"$ref": "#"}), or nests deeper than this validator follows, so no output can be checked against it`; a schema nested past the interpreter's recursion limit returns the same.
    `validate_json` answers it as it answers a reference to nowhere.
233. **`python -m bantamkit.memory`'s read commands no longer create the store's directories**
    (#316 G11, the driver's row 2). `status`, `list`, `lint`, `archived` and `candidates`
    without `--apply` open the store with `create=False`: a store that is not there reads as empty
    (`facts: 0`, exit 0) and nothing is made, where they ran `mkdir` (and wrote `.bantamkit/.gitignore`)
    first. So `status --store /`, which said `memory store is not writable: /: Read-only file system;
    ...` and exited 1, now answers. The write commands (`compact`, `merge`, `archive`, `restore`,
    `candidates --apply`) still create the store, and at `/` still refuse with that sentence.
234. **`schema_error` no longer runs `jsonschema`'s `check_schema` after the compiled schema check**
    (#316 G11, the driver's row 3). Since entry 230 the compiled check refuses every shape
    the metaschemas type, and the metaschema refused none of the 3,937 schemas of J103-D6's corpus
    the compiled check passed, so the second check was cost only: validate-small (pure Python,
    best of 7) 0.117 ms at J103-D8, 0.012 ms now. What it could still refuse is a `format` a checker
    installed beside `jsonschema` asserts (`$id` or `$ref` not a URI with `rfc3987` installed): such
    a schema now validates, as the npm package (which checks no format there) does, where it
    raised `jsonschema.SchemaError`.
235. **A pack JSON asset nested more than 512 levels is refused by every loader** (#316 G11 A3; the limit and the sentence family of entry 167, which refused a tool manifest).
    `load_schema("<name>")` over a schema nested past `PARSE_JSON_DEPTH` raises `ValueError: schema
    asset <path> is nested too deeply (more than 512 levels), so this refuses to read it` before
    the file is parsed: it read 513 and 2,000 levels and raised `RecursionError: maximum recursion
    depth exceeded while decoding a JSON array from a unicode string` at 100,000 (measured on
    14097e6c, CPython 3.12.13). `load_tool` and `load_tool_asset` keep entry 167's `ValueError:
    tool asset <path> is nested too deeply ...`, now raised by the generated loader for
    both; 512 levels are still read.
630. **The two `Path.resolve()` errors pickle as the builtin they stand for** (#316;
    J103-DX found it beside its F2). `pickle.dumps` of the `RuntimeError` a symlink loop raises
    out of a path resolve, and of the `ValueError` an embedded NUL raises, failed with
    `PicklingError: Can't pickle <class '_PyResolveRuntimeError'>: it's not the same object as
    builtins.RuntimeError` (and `... '_PyResolveValueError'> ... builtins.ValueError`); each now
    round-trips as `RuntimeError('m')` / `ValueError('m')` with the same `args` and `str()`, as
    0.40's builtin did and as entries 220 and 221's `KeyError` / `TypeError` twins already
    do (measured on 6d3e2252, CPython 3.12.13, `pickle.loads(pickle.dumps(cls('m')))`).
    Their own `repr()` and `type(e).__name__` read the builtin too (review row b):
    `_PyResolveRuntimeError("Symlink loop from ...")` -> `RuntimeError("Symlink loop from ...")`,
    `_PyResolveValueError('lstat: embedded null character in path')` -> `ValueError(...)`, as
    0.40's builtin read; the traceback line, `isinstance`, `except` and pickling are unchanged.
631. **`BantamError` is generated, and every error of its family constructs as CPython does**
    (#316; owner ruling 2026-12-12, design B). `bantamkit.client.BantamError` is now
    `bantamkit._generated.errors.BantamError`, compiled from `runtime-ts/src/errors.ts` (its
    `__module__` reads `bantamkit._generated.errors`; `bantamkit.client.BantamError` still names
    it, so old pickles load). The eight generated subclasses (`AssetNotFound`,
    `ContractParseError`, `DocumentReadError`, `PriceTableError`, `SkillAuditError`,
    `TokenLedgerError`, `MemoryBudgetExceeded`, `MemoryValidationError`) were built as JS builds an
    Error and now construct as v0.40's hand-written classes did: `AssetNotFound(None)` was
    `str` `'null'`, `args` `('null',)` and is `'None'`, `(None,)`; `AssetNotFound(5)` `args`
    `('5',)` -> `(5,)`; `AssetNotFound('a', 'b')` `str` `'a'` -> `"('a', 'b')"`;
    `AssetNotFound()` `args` `('',)` -> `()` (`repr` and the pickled copy follow). One string
    message answers as before. The base and its ten hand-written subclasses (`TransportError`,
    `APIError`, `MaxTurnsExceeded`, `StructuredOutputError`, `CritiqueExhausted`,
    `EvalConfigError`, `PerturbationError`, `DocumentSetupError`, `UnaskedAnswerError`,
    `UncheckedAnswerError`) keep `args`, `str()`, `repr()`, pickling, `issubclass`
    and `except BantamError` for every shape; each instance now also carries JS's Error face:
    `e.message` (the first argument as JS's `String()`: `'null'` for `None`) and `e.name` (the
    class's name), which compiled code reads (it raised `ts2py: reading 'message' of a Python
    exception is outside the subset`), and the base's MRO holds the runtime's `_JsPyArgsError`.
    A subclass of your own that defines `name` or `message` itself (on the instance before
    `super().__init__`, as a class attribute or as a property) keeps its own value, as on v0.40;
    the face is added only where it does not (review F2).
    `BantamError.__doc__` is unchanged (measured on 3412429d and this tree, CPython 3.12.13, the 19
    classes x 7 argument shapes).
632. **A Python object that is not a value of the subset is refused by generated code, not read
    as `undefined`** (#316; documented by J103-UX, review F5). A `tuple`,
    `types.MappingProxyType`, `types.SimpleNamespace`, dataclass or plain instance handed straight
    to a function of the private `bantamkit._generated` modules answered `undefined` for a
    property read and `false` for `k in obj`; it now raises `TypeError: crabpot: reading 'a' of a
    tuple (a Python object that is not a value of the subset) is outside the subset` (and the
    `'k' in a <type>` twin). The public functions convert such values at the crossing, so no
    public call is measured to reach it; measured on the reviewer's probe, 15 of 50 direct calls
    move, every one this refusal.

Entries 650 and 651 are the change of compiler from the in-repository `ts2py` to crabpot.
No released version had `ts2py`'s sentences or its runtime file, so their "before" is this tree
just before the change, not 0.40. The npm package did not change.

650. **The refusal prefix `ts2py: ` is now `crabpot: `.** The generated code's refusals of a value
    or a call it does not cover start with the new name; the rest of each sentence is unchanged.
    `workplan.plan([{"id": "a", "depends_on": [], "touches": ("x",)}])` raised `TypeError: ts2py:
    JSON.stringify of tuple is outside the subset` and now raises `TypeError: crabpot:
    JSON.stringify of tuple is outside the subset`.
651. **`bantamkit` depends on `crabpot-runtime`, at one exact version.** `pip install bantamkit`
    installs it with the package. The private module `bantamkit._generated._ts2py_runtime` is gone;
    the generated modules import the package `crabpot_runtime`, and refuse to import with another
    version of it.

The codec registry and the HTML5 entity table the document reader's port uses
(`runtime-ts/src/charsets.ts`, `htmlentities.ts`) are compiled to the Python package as well
(#316 G8) and held equal to the registry the Python reader resolves a MIME `charset` label
through; no answer changes, and decoding still runs on CPython's codecs.

The repo map (`bantamkit.repomap`, the `repo_map` tool's engine) is compiled from
`runtime-ts/src/repomap.ts` as well (#316 G8); `bantamkit/repomap.py` keeps its public names
over it. No answer changes: over 17,700 seeded calls and 127 edge calls the module answers what 0.40
answered. Where 0.40's Python and npm packages already answered differently (a root or a `files`
entry holding `link/..` or an absolute path, a NUL in a path, `None` or a float for an option), the
Python package kept its 0.40 answer at that point; the owner ruled those 13 calls on 2026-12-10 and
entries 88-90 below move them (`docs/porting.md`, *G8 as it stands*).

The document reader (`bantamkit.docread`: `sniff`, `extract`, `page` and the `document_read` tool's
engine) is compiled from `runtime-ts/src/docread.ts` as well (#316 G8); `bantamkit/docread.py`
keeps its public names, dataclasses and ceilings over it. It still parses with CPython: the zip
container (`zipfile`, `zlib`), the XML (expat), the HTML (`html.parser`), the MIME message (`email`)
and the charset decode (CPython's codecs) are adapter rows to the code 0.40 ran, and PDF, `.doc` and
`.rtf` are read by the same Python as before. No answer changes: over 1,818 files and 30,063 calls
the reader answers what this branch answered before it, and where 0.40's Python and npm packages
already answered differently the Python package keeps its answer, unruled (`docs/porting.md`, *G8 as
it stands*).

The generated document reader reads large workbooks, Word documents and text files as fast as the
hand-written one did (#316 G8, J96-P; a small workbook, HTML or MHTML file still takes up to 0.1 ms
longer, `docs/porting.md`, *G8 as it stands*): one worksheet's cells, a document's paragraphs, the shared strings and a text file's lines
are each walked by the Python reader's own loop behind a seam, and the zip a read opens is closed
when the read ends, on a refusal or an error too, as 0.40 closed it. No answer changes.

The G8 review's findings are fixed (#316 G8), and with them the answers J96-4 had moved
without a ruling are 0.40's again: `sniff` / `extract` close the zip they opened whatever the read
raises (a member name that is not UTF-8 raised past the close before); a value rebound on
`bantamkit.docread` or `bantamkit.repomap` (`XLSX_MAX_COLUMNS`, `MAX_FILE_BYTES`, `SKIP_DIRS`,
`MIN_REFERENCE_LENGTH`, `LANGUAGES`, the `OMIT_*` sentences, `sniff`, `scan_definitions` and the
other module-level names those modules read at call time: 48 in `docread`, 28 in `repomap`) reaches
the read again, as it did in 0.40; a refusal is raised `from None` over the library error again,
and `DocumentReadError` is `bantamkit.docread.DocumentReadError` again (its `repr`, pickle and the
last traceback line); a hand-built `Document` whose part names are not strings answers `part` and
`page` as 0.40 did; `bantamkit.repomap.field` imports again. A conformance run with
`BANTAMKIT_J96_RECORD` set now says last that it recorded pins and is not a gate, and exits 3.
What remains moved: rebinding one of the 42 PRIVATE helpers the hand-written modules had
(`docread._cell_text`, `repomap._scan_tree` ...) no longer reaches the read, because those
functions are now generated code and not module attributes; waiting for the owner
(`docs/porting.md`, *G8 as it stands*, J96-X).

The update line (`bantamkit.updatecheck`: `load_record`, `decide`, `update_status`, `update_line`,
the line `bantamkit_status` and the session header print) and the version order
(`selfupdate.compare_versions`) are compiled from `runtime-ts/src/updatecheck.ts` and
`runtime-ts/src/versioncmp.ts` (#316 G9); `bantamkit/updatecheck.py` keeps its public names
and every name a caller could rebind over them, and `bantamkit.updatecheck` no longer imports
`bantamkit.selfupdate` (the import cycle between the two is gone). The record is still read and
parsed by the Python code 0.40 ran, and versions still compare exactly (Python's integers, and
code points for text). Where 0.40's Python and npm packages answered differently (a version part
past 2^53, a superscript or non-ASCII digit, NaN in a record, padding of U+001C-U+001F, U+0085 or
U+FEFF, a record nested too deeply) the owner ruled on 2026-12-10, and the answers that moved are
entries 95-97; otherwise, over 11,408 seeded calls and 1,877 edge calls, the module answers what
0.40 answered. The update line takes up to 4.4 microseconds longer a call on the pure build (3.0
compiled); importing the four G9 modules takes 1-4 ms less.

The MCP report (`--mcp-report`, `bantamkit.mcpreport`) is compiled from
`runtime-ts/src/mcpreport.ts` (#316 G9); `bantamkit/mcpreport.py` keeps its public names, its
dataclasses and every name a caller could rebind over them. The logs are still read, parsed and
stamped by the Python code 0.40 ran. Where 0.40's Python and npm packages answered differently
(non-ASCII digits, a line nested 100,000 deep, a U+2028 or CR inside a failure message, durations
above 2^53 ms, a float window) the owner ruled on 2026-12-10: the answers that moved are entries
98-100, and durations above 2^53 ms keep Python's exact integers (the npm package moved to them);
otherwise, over 36 report runs on real and synthetic host logs and 12,425 direct answers, the module
answers what 0.40 answered. A report over 5,000 calls takes 106 ms
instead of 1,328 (63 ms compiled; 29 ms instead of 248 on Node); a 20-call report takes 0.22 ms
longer on the pure build and as long as before compiled.

The host installer (`--install <host>`, `--install-hooks`, `--remove-hooks`,
`bantamkit.hostinstall`) is compiled from `runtime-ts/src/hostinstall.ts` (#316 G9);
`bantamkit/hostinstall.py` keeps its public names, its exception classes and every name a caller
could rebind over them. Host configs are still backed up and written by the Python code 0.40 ran,
and the claude CLI is still asked the same way. Where 0.40's Python and npm packages answered
differently (a file that is not UTF-8, holds only U+001C-U+001F or U+0085, has bare CR line ends or
is nested too deeply, a `null` server table or hook entry, a directory that cannot be searched, a
command line ending in U+001C-U+001F, U+0085 or U+FEFF, the quoting of an unknown host) the owner
ruled on 2026-12-10, and the answers that moved are entries 101-108 (the `TypeError` of a bad
argument stays each package's own); `this_command` from a virtual environment names that
environment's interpreter (entry 109). Otherwise, over 231 runs of the installer on synthetic
configs and copies of real ones and 697 direct calls, the bytes written, the backups, modes and
links and every printed line are what 0.40 wrote and printed. A hooks install + remove takes 0.16 ms
longer on the pure build (1.78 ms instead of 1.62) and 0.09 ms longer compiled.

The `--update` decision (everything after the package index answered: the version read from
pip's report, the record, the comparison, the route, the installer's report and the read-back) is
compiled from `runtime-ts/src/selfupdatecore.ts` (#316 G9); `bantamkit/selfupdate.py`
keeps its public names, `UpdateRefused`, `Origin` and every name a caller could rebind over them,
and the index request, the installer spawn and the read-back stay the hand-written Python 0.40
ran. Over 993 direct calls and 60 `--update` runs with a stub package manager, the sentences,
exit codes, the order of stdout and stderr, the installer's argv and the record's bytes and mode
(0600, now on both packages) are what 0.40 printed and wrote, but for the whitespace stripped from
the index's version and the installer's words (entry 97, ruled 2026-12-10) and the nestings past
the recursion limit (entry 110). `--update` decides 0.01 ms slower on the pure build.

120. **A checkpoint path of `''`, `.` or `./` takes no lock** (#351 item 7). `clock_out`
     on the working directory took `<cwd>.lock` in its PARENT before the read refused the path:
     when another writer held a file of that name it waited `LOCK_WAIT_MS` (5 s) and answered
     `checkpoint locked by another clock-out, nothing written: <parent>/<cwd>.lock`, and otherwise
     created and removed that file. It now answers `checkpoint unreadable: [Errno 21] Is a
     directory: '.'` at once, the answer it gave without such a file, and touches nothing outside
     the directory. `draft` with `checkpoint` `.` or `./` answers `checkpoint . already exists;
     shiftwork_draft never overwrites a job` at once, where it answered the lock sentence.
121. **A lock whose holder line cannot be written is removed** (#351 item 5). When writing the pid
     into a new `<checkpoint>.lock` failed (`ENOSPC`, `EIO`), `clock_out` and `draft` raised
     `OSError: [Errno 28] No space left on device` and left the lock behind, so every writer was
     refused for the next 30 s. The lock is now removed and the call is refused with nothing
     written (entry 131).
122. **A lock is judged by its holder first** (#351 item 2). A lock now holds
     `<pid>\n<host>\n<16 hex>\n` (0.40 wrote `<pid>\n`; the first line is still the pid). A lock
     that names this host and a pid no process holds (`kill(pid, 0)` answers ESRCH) is a dead
     holder's and is taken over at once, where 0.40 waited 5 s and answered `checkpoint locked
     by another clock-out, nothing written: <lock>` for the 30 s after the holder died. Any other
     lock is judged by its age, as before. A 0.40 lock (`<pid>\n`) whose pid is alive on this host
     is given ten stale windows (5 minutes), where 0.40 took it over after one (30 s): between the
     two, `clock_out` now answers the lock sentence. Windows never asks about a pid (age alone).
123. **A writer whose lock was taken writes nothing** (#351 item 3). A clock-out whose lock was
     taken over while it ran (it was frozen past the window, or a 0.40 waiter took it) renamed
     its checkpoint over the other writer's, answered `ok`, and then removed the OTHER writer's
     lock. It now answers `checkpoint lock lost to another clock-out, last log line uncommitted:
     <lock>` (a new sentence), writes no checkpoint, marks its accounting line `uncommitted` as a
     failed write does (so the retry is accepted), and leaves the other writer's lock. A stale lock
     is taken over by one waiter at a time (`<lock>.steal`, created exclusively), so two waiters
     no longer both hold it: 8 processes on a dead holder's lock lost 6 of 8 updates on 0.40.0.
     The check and the rename are two steps: on one host a holder frozen between them keeps its
     lock (entry 127); a holder on another host sharing the directory (NFS) frozen there past
     30 s can still overwrite the writer that took its lock (`docs/shiftwork.md`, *Known limits*).
124. **A clock-out longer than 30 s keeps its lock** (#351 item 4). The holder refreshes the lock's
     mtime every 10 s from a thread of its own; another writer now waits and answers the lock
     sentence, where 0.40 took the lock over after 30 s and one of the two updates was lost. A
     holder that is stopped (Ctrl-Z, a debugger, a paused VM) stops refreshing too; on its own host
     it keeps the lock for ten windows (5 minutes, entry 127), on another host for one.
125. **A killed writer's temp file is removed** (#351 item 6). Under the lock, `clock_out` and
     `draft` remove `<checkpoint>.<pid>.<8 hex>.tmp` files of their own checkpoint whose writer's
     pid is gone or that are older than 30 s; 0.40 left them forever. Another checkpoint's temps,
     names off that pattern and directories are left alone.
126. **The checkpoint is fsynced before it is renamed** (#351 item 1). `clock_out` and `draft`
     fsync each temp before the rename and the directory after it (POSIX; Windows syncs the file
     only), so a power cut after the rename no longer leaves an empty checkpoint where the drive
     honours a flush (on macOS since entry 128: until then Python's fsync did not flush the
     drive's cache, Node's did). An fsync that fails answers
     `checkpoint unwritable, last log line uncommitted: [Errno 5] Input/output error: '<path>'`,
     the sentence a failed write already gave, and the checkpoint is unchanged.
127. **A live holder on this host is not taken by its age** (#351). A lock naming this
     host and a pid that is alive was taken over once it was older than 30 s, so a holder frozen
     (Ctrl-Z, a debugger, a paused VM) after its last check and before its rename overwrote the
     update of the writer that took it: both answered `ok` and one update was gone (7 of 8 trials). Such a lock is now waited on for ten stale windows (5 minutes) since its holder last
     refreshed it; each writer answers `checkpoint locked by another clock-out, nothing written:
     <lock>` after 5 s, as for any held lock. Past the ten windows it is taken as a pid reused by
     another process, and the taker removes the old holder's temp before it reads, so the holder,
     if it wakes, answers `checkpoint lock lost to another clock-out, last log line uncommitted:
     <lock>` and writes nothing. That sentence also replaces `checkpoint unwritable, last log line
     uncommitted: [Errno 2] No such file or directory: '<checkpoint>'`, which named the checkpoint
     as missing when it was the holder's own temp that had been removed.
128. **Every fsync is a full flush on macOS, as Node's is** (#351). Python synced each
     file with `os.fsync`, plain fsync(2), which on macOS hands the data to the drive and does not
     make the drive write its cache; Node's `fs.fsyncSync` is libuv's, which asks for
     `fcntl(F_FULLFSYNC)` there. Python now makes libuv's calls (F_FULLFSYNC, then
     F_BARRIERFSYNC, then fsync(2) where a file system refuses the first) for the checkpoint temp
     and its directory, the draft's files, the retention archive and the skill file writes; on
     Linux both make fsync(2), on Windows both `FlushFileBuffers`. Answers do not change; a
     `clock_out` costs more on macOS (see `docs/shiftwork.md`, *Durability*).
129. **A file beside the checkpoint that is not a lock is never removed** (#351). A
     checkpoint named `yarn` takes `yarn.lock` as its lock, so `clock_out('yarn', ...)` or
     `draft(checkpoint='yarn')` beside a user's `yarn.lock` (or `Cargo.lock`, `Gemfile.lock`,
     `flake.lock`) older than 30 s judged it a dead writer's lock and DELETED it, then went on (0.40
     did the same); a fresh one made it wait 5 s and answer `checkpoint locked by another clock-out,
     nothing written: <lock>`. A lock path holding text no clock-out writes (anything but empty,
     `<pid>\n`, `<pid>\n<host>\n<16 hex>\n` or a prefix of one being written) is now refused at
     once and left as it is: `checkpoint lock is a file no clock-out wrote, nothing written:
     <lock>` (a new sentence), from `clock_out` and `draft` alike.
130. **A draft to an existing job spelled with a trailing slash is refused** (#351).
     `draft(checkpoint='cp.json/', write=True)` beside an existing `cp.json` overwrote that job
     (0.40 did too): the existence test saw no `cp.json/` (ENOTDIR) while the rename landed on
     `cp.json`. It now answers `checkpoint cp.json/ already exists; shiftwork_draft never
     overwrites a job`, the answer `cp.json` gets, and writes nothing.
131. **A lock that cannot be written refuses the call** (#351). When the pid line could not
     be written into a new lock (`ENOSPC`, `EIO`, `EDQUOT`), entry 121 removed the lock and went on
     UNLOCKED, landing `ok` when the checkpoint write then succeeded, with no protection from a
     writer that did hold the lock. `clock_out` and `draft` now answer `checkpoint lock
     unwritable, nothing written: <lock>` (a new sentence) and write nothing. A disk that is
     full refuses the lock's create itself, which still goes on to the write that names the cause:
     `checkpoint unwritable, last log line uncommitted: [Errno 28] No space left on device:
     '<checkpoint>'` and, for an immutable checkpoint, `... [Errno 1] Operation not permitted:
     '<checkpoint>'`, both unchanged (measured on a full 2 MB HFS+ volume and with `chflags uchg`).
132. **A checkpoint path that names a directory takes no lock** (#351). Entry 120 for `..`,
     `a/..`, an existing directory and a link to one: `clock_out` took `<parent>.lock` beside the
     directory and swept that directory for temps before the read refused the path, so a held file
     of that name made it wait 5 s and answer `checkpoint locked by another clock-out, nothing
     written: <lock>`. It now answers `checkpoint unreadable: [Errno 21] Is a directory: '..'` at
     once, the answer it gave otherwise, and touches nothing; `draft` answers its `already exists`
     at once. A draft to `a/..` where `a` did not exist wrote its briefs and then answered
     `checkpoint a/.. unwritable: [Errno 21] Is a directory: 'a/..'`; it now answers `checkpoint
     a/.. already exists; shiftwork_draft never overwrites a job` and writes nothing.
133. **A draft whose lock was taken writes no checkpoint** (#351). `draft` renamed its
     checkpoint without checking that it still held the lock, so a draft frozen past the stale
     window could land over a job another writer had made meanwhile. It now checks, as `clock_out`
     does, and answers `checkpoint lock lost to another clock-out, checkpoint not written: <lock>`
     (a new sentence) with the briefs it wrote in `written`.

### Changed (npm)

The answers of the npm package that change in 1.0.0 are below. Entries 1 to 8 are shift work: entry 1
moves to the Python package's answer (owner ruling of 2026-11-28); entries 2 to 8 move the npm
package to the answer the Python package now gives, where 0.40's npm package read, threw or wrote.
Entries 9 to 12 are `SKILL.md` files: the npm package now refuses the frontmatter the Python package
refused (owner ruling of 2026-11-29, #316 G6). Entries 13 to 15 are reply-native and the touch
summary (owner rulings of 2026-12-04, #316 G7); entries 16 to 18 are the touch repository facts
(owner rulings of 2026-12-04, #316 G7); entry 19 is the hook's same-store check (owner ruling
G7-1 of 2026-12-10, #316 G7); entry 20 is the document reader's zip container (owner rulings
G8 DZ1-DZ4 of 2026-12-10, #316 G8); entry 21 is its XML parser (owner rulings G8 DX1-DX4
and DX7 of 2026-12-10); entry 22 is its MIME `charset` parameter (owner ruling G8 DC6 of
2026-12-10); entry 23 is the repo map's paths (owner ruling G8 of 2026-12-10, the repomap
path calls), entry 24 its non-integer options (the repomap non-integer calls); entries from 30 are the install group (owner rulings of
2026-12-10, #316 G9). Entries from 60 move the npm package to the Python package's answer, or
to one sentence both now give, under the owner's 1.0.0 definition of 2026-12-11 (#316; entries 67-72 were measured on ebd8ae65, the branch base; entries 73-74, on
e02a96dd).
Each was measured on the 0.40.0 source and on this tree,
Node v26.13.0, with the same input:

1. **A follow-up `brief_path` through `..` is resolved by the OS, not folded as text.**
   `clockOut` with a follow-up whose `brief_path` is `briefs/nosuch/../F1.md`, where `briefs/F1.md`
   exists and `briefs/nosuch` does not, accepted it in 0.40 (`path.join` folded `nosuch/..`
   away). It is now refused `follow-up F1 names brief briefs/nosuch/../F1.md, which is not a file`,
   the Python package's answer, because the OS cannot open that path. Through a directory that
   exists (`briefs/there/../F1.md`) the brief is still found. A `brief_path` ending in a separator
   (`briefs/F1.md/`) is refused as in 0.40; the Python package now refuses it too (entry 25 above).

2. **An argument of the wrong kind is refused, and nothing is written.** `clockOut` (the
   package's public API; the MCP tools refuse these arguments first) read a `handoffPatch`,
   `followUps` or `agreements` of the wrong kind as nothing and wrote: `handoffPatch` `true`, `5` or
   `"x"` answered `ok` and moved the cursor from `N1` to `N2`, as did `followUps` `{}` or `agreements`
   `5`; a follow-up item `null` answered `follow-up None names brief None, which is not a file`. Now
   `handoff_patch must be an object`, `follow_ups must be a list`, `follow_ups[0] must be an object`
   and `agreements must be an object`, with the cursor at `N1` (Python's entry 26).
3. **`agreements.adopt` and `agreements.retire` of the wrong kind are refused by name.** `adopt:
   [5]`, `adopt: "abc"` and `retire: "a1"` answered `ok` and wrote; they now answer `agreements.adopt
   must be a list of strings` and `agreements.retire must be a list of strings` (Python's entry 29).
4. **A follow-up `brief_path` holding a NUL or a lone surrogate is `not a file`.** `briefs/F1.md` followed
   by a NUL raised `OSError: [Errno 0] ERR_INVALID_ARG_VALUE` out of the file test; `briefs/F<U+D800>.md` was tested as
   `briefs/F<U+FFFD>.md`, and a follow-up naming it was accepted when that file existed. Both now
   answer `follow-up F1 names brief <path>, which is not a file`.
5. **A checkpoint path, a relay probe or a draft holding a NUL or a lone surrogate is refused by
   sentence.** A NUL in a checkpoint path answered `checkpoint unreadable: [Errno 0]
   ERR_INVALID_ARG_VALUE`; a lone surrogate read, briefed and wrote the `U+FFFD`-named file, or
   answered `[Errno 2] No such file or directory: '<dir>/cp\ufffd.json'`. A NUL in a relay probe
   threw `TypeError: The argument 'file' must be a string without null bytes`; a lone surrogate ran
   the probe with the substituted text; one added at `clockOut` through `open_questions` was written
   and made every later `clockIn` throw. A draft with `write` and a lone surrogate in a brief's text
   or a path wrote a `U+FFFD`-named file (`draft cursor=a`); a NUL in its paths answered `… unwritable:
   [Errno 0] ERR_INVALID_ARG_VALUE`. All now answer the sentences of Python's entries 30 to 32.
6. **The ledger keeps what it was written as.** `clockIn` read `<checkpoint>.log.jsonl` through
   `toJs`, so a `frozen` line's `base_sha` of `1.0` was spelled `1`, `[1, 2.0]` as `[1, 2]`,
   `123456789012345678901234567890` as `1.2345678901234568e+29` and `9007199254740993` as
   `9007199254740992.0`; a candidate's spent tokens were summed as doubles (`9007199254740993` and
   `0` gave `9007199254740992 of 100`; `99999999999999999999` gave `100000000000000000000 of 100`).
   Now the sentences spell them as Python does (`frozen at 1.0`, `[1, 2.0]`, `9007199254740993`) and
   the sum is exact (`9007199254740993 of 100`). A non-finite figure under a capped candidate answered
   `spent: Infinity of 100` for infinity and briefed for `NaN` (read as 0); both now answer Python's
   entry 33 sentence. The job budget's arithmetic is unchanged.
7. **A follow-up `touches` item that is not a string is spelled as JSON.** `touches: [["x"]]`
   answered `node F1 touches [{"t":"str","v":"x"}], which is not a plain relative path` (the
   package's internal tagged form), `[{"a": 1}]` answered `…touches {}…`, and `[5]` threw `Do not
   know how to serialize a BigInt`. Now `["x"]`, `{"a":1}` and `5`, as Python writes them.
8. **A relay probe that ignores SIGTERM is killed at the timeout.** For a probe of `trap '' TERM;
   sleep 33; touch late; exit 0`, `clockIn` waited for the shell: it sent SIGTERM at 30 s, the shell
   ignored it, ran to its end and left the file `late`, and `clockIn` returned (`escalate`, the
   timeout counting as a failed probe) after 33,018 ms. The probe is now killed with SIGKILL, as the
   Python package always did: `escalate` after 30,008 ms and no `late`. The case takes about 30 s a
   side and runs only with `BANTAMKIT_CONFORMANCE_SLOW=1`.
9. **A `SKILL.md` frontmatter holding a character YAML cannot hold is refused.** `parseSkill`, which
   the skill layer, the skill audit and the skill report read every `SKILL.md` through, read a raw
   NUL, a lone surrogate, DEL, a C1 control or U+FFFE into the skill: `description: x<NUL>y` gave
   the description `x\u0000y` in 0.40, `name: a<U+D800>b` the name `a\ud800b`, and `x<U+007F>y`,
   `x<U+0090>y`, `x<U+FFFE>y` were read the same way. Each now raises `SKILL.md frontmatter is not
   a readable mapping`, the Python package's answer (PyYAML refuses every character outside its
   printable set: NUL and the C0 controls but tab, LF and CR, DEL, the C1 controls but U+0085, the
   surrogates, U+FFFE and U+FFFF). So the skill layer skips such a skill and the audit names it,
   as in Python. Only the frontmatter is read so; the body is unchanged.
10. **A line break YAML 1.1 knows and JavaScript text does not is a line break.** CR, U+0085,
    U+2028 and U+2029 were plain characters inside a frontmatter value: `description: x<U+2028>y`
    gave `x\u2028y`, and `metadata:` / `  k: x<U+2028>y` gave `{"k": "x\u2028y"}`. Where the
    break leaves text PyYAML cannot read as a line (here `y` at column 0 with no `key:`), the file
    is now refused `SKILL.md frontmatter is not a readable mapping`. Where PyYAML reads on, so does
    the npm package: `description: "x<U+2028>y"` is still `x\u2028y`, and a comment cut by a break
    before a key (`description: d # c<U+2028>license: x`) still reads as `d`. A comment cut by a
    break before the value of an empty key is read as the value: `description: # c<U+2028>- y`
    gave the description `""` in 0.40 and is now refused `SKILL.md description is not a string`.
11. **A metadata key that YAML reads as no string is named as such.** `metadata:` / `  yes: x` (or
    `  null: x`; any of YAML 1.1's booleans and nulls) was read as a key `"yes"`; it now raises
    `SKILL.md metadata is not a mapping`. `metadata:` / `  1: x` (or `  ~: x`, `  1.5: x`) raised
    `SKILL.md frontmatter is not a readable mapping` in 0.40 and now raises `SKILL.md metadata is
    not a mapping`, after the name and description checks as in Python: the same file with no
    `name` raises `SKILL.md has no string name`.
12. **A top-level frontmatter key `yes:` or `null:` is refused.** `name: a-b` / `description: d` /
    `yes: x` parsed in 0.40 (the key was ignored); it now raises `SKILL.md frontmatter is not a
    readable mapping`, as in Python, which reads the key as `True` and the frontmatter as no mapping
    of strings.
13. **Reply-native keeps a quoted single character outside the BMP.** The prompt frame blanked a
    single-quoted span of two or more UTF-16 units, so `x'😀'y` framed as `x y`; it now counts
    characters, as the Python package does, and keeps `'😀'` (owner ruling of 2026-12-04, Q9).
14. **Reply-native's status line reads a record of another shape as unreadable.** Over a
    hand-edited `reply-native.json` with `mode: fixed` and `lang` missing or `null`, `mode: null`,
    `rawLang: false`, or an invalid UTF-8 byte inside a value, the line rendered `undefined`,
    `null`, `false` or U+FFFD; it now reads `the last record is unreadable`, as the Python package
    does (Q11).
15. **`lastSessionLine` refuses a `now` that is not a ledger stamp.** It answered `NaN d ago`; it
    now throws `RangeError: not a ledger timestamp: "<now>"`, the Python package's refusal (Q10).
    The hook passes the current time, always a ledger stamp.
16. **A touch row's path is NFC.** `relPath` of a file under a directory created NFD (`cafe` and
    U+0301) and named NFC answered the on-disk NFD bytes; it now answers NFC (`café/x.txt`), the
    spelling `git ls-files` lists on macOS (Q1).
17. **A file name holding a lone surrogate gets no touch row.** `relPath` of `Src/\ud800.ts` or
    `Src/\udc80.ts` answered that path; it now answers null, and the hook records nothing (Q7).
18. **A git probe that times out is kept for a minute.** `gitOnPath` kept a `git --version` that
    ran past `GIT_TIMEOUT_MS` as `{"key", "ok": false}` for ten minutes; it now keeps it as
    `{"key", "timeout": true}` for `GIT_PROBE_TIMEOUT_TTL_S` (60 s), then probes again (Q13). A
    probe that could not spawn, or that a signal ended, is still not kept.
19. **A project store that links to the profile store is the profile store.** At SessionStart, a
    project whose `.bantamkit/memory` is a symlink to `~/.bantamkit/memory`, with the host's
    auto-memory directory configured, exported the profile's facts into that directory (one
    profile fact: `prof-fact.md` and an index line in `MEMORY.md`, `nativeExported: 1`), because
    the hook compared the two paths as text. It now compares them after resolving links, as the
    Python package does, so it is one store and nothing is exported (G7-1).
20. **The document reader reads a zip as the Python package does** (G8 DZ1, DZ2, DZ4; DZ3 one new
    refusal). `extract` of an `.xlsx` whose sheet's LOCAL header names another file
    (`xl/worksheets/OTHER.xml`) refuses it (`... its xl/worksheets/sheet1.xml is damaged (File name
    in directory 'xl/worksheets/sheet1.xml' and header b'xl/worksheets/OTHER.xml' differ.), so this
    reader cannot read it`); 0.40 rendered the sheet. A local name flagged UTF-8 that is not lets
    `UnicodeDecodeError` escape, as on Python. A member name holding a NUL is cut there
    (`xl/media/a\0b.png` is the media item `xl/media/a`, `what: "?"`; 0.40: `png`). A relationship
    Target ending in `/` (`worksheets/sheet1.xml/`) names `xl/worksheets/sheet1.xml` and the sheet is
    read (0.40: `... has no xl/worksheets/sheet1.xml/; it contains: ...`). A central-directory name
    flagged UTF-8 that is not UTF-8 is refused by `sniff` and `extract` in the sentence of Python
    entry 82; 0.40 read the workbook with U+FFFD in that name.
21. **The document reader parses XML as the Python package does** (G8 DX1-DX4, DX7). An entity
    chain that expands past expat's guard (8 MiB in all and more than 100 times the document's own
    bytes) is refused: `extract` of an `.xlsx` whose cell holds `&g;` (10^7 characters) answers `...
    its xl/worksheets/sheet1.xml is not well-formed XML, so this reader cannot parse it`, where 0.40
    rendered the 10^7 characters and, at 10^9, spent 8.5 s and 2.6 GB before `RangeError: Invalid
    string length` (now about 0.1 s and 150 MB). A sheet nested 20,000 (or 1,000,000) elements deep
    is read (0.40: `RangeError: Maximum call stack size exceeded`). A comment holding `--` or ending
    `--->`, a processing instruction whose target is `XML` in any case (or `<?xml ...?>` inside the
    DOCTYPE's internal subset or an entity) are not well-formed (0.40 read them). A declaration's
    version is any run of letters, digits, `.`, `_`, `-`, empty included: `version="2.0"` is read
    (0.40: not well-formed).
22. **The document reader reads a MIME part's `charset` as Python's `email.policy.default` does**
    (G8 DC6). `Content-Type` is parsed and re-rendered the way that policy does before the
    parameter is read: `charset="c\p1252"` is `cp1252` and `charset=cp1252 (comment)` is `cp1252`
    (0.40 kept the backslash and the comment, found no codec and read `caf�`); `charset='cp1252'`
    is no charset at all and `charset=""cp1252""` an empty one (0.40 stripped the quotes and read
    `café`; both now read `caf�`); RFC 2231 values and sections (`charset*=us-ascii'en'cp1252`,
    `charset*0=cp; charset*1=1252`) are joined, so the checked-in `rfc2231-charset.eml` reads
    `café au lait` (0.40: `caf� au lait`). A `charset*="utf-8''"` (an empty RFC 2231 value) lets
    `IndexError: list index out of range` escape `extract`, and a UTF-16 RFC 2231 value cut short
    `UnicodeDecodeError`, as on Python (0.40 read both).
23. **The repo map leaves `..` to the OS and reads an absolute `files` entry** (G8, the repomap path
    calls: "Python, OS path semantics"). `repoMap` and `walkSources` join with `PurePath`'s rule
    (`pyJoin`), not `path.join`, for the root, the walk and each `files` entry. Through a directory
    symlink `other/link -> ../real`, the root `other/link/..` is the link target's parent: the walk
    lists that tree (0.40 joined `other/link/../real` lexically to `other/real`, which is not there,
    and listed only the root's own files); `files: ['link/../top.py']` under `other` reads the
    `top.py` beside `real` and is labelled `link/../top.py` (0.40: unreadable); an absolute `files`
    entry replaces the root and is read and labelled as given (0.40 appended it to the root, an
    unreadable path). Paths without `..` or an absolute entry open the same files as before; a
    `files` entry ending in a separator keeps it, as in 0.40 (the Python package drops it: not ruled).
24. **The repo map refuses an `iterations` or `perFile` that is not an integer** (G8, the repomap
    non-integer calls: both runtimes refuse with one sentence). `repoMap(root, { iterations: 2.5 })`
    throws `TypeError: iterations must be an integer; got 2.5` where there is a file to rank (0.40
    ran three rounds), and `{ perFile: 1.5 }` throws `TypeError: per_file must be an integer; got
    1.5` where a file holds more definitions than that (0.40 kept one). The name in the sentence is
    the Python keyword, the same on both packages. A finite value only: `NaN`
    and the infinities answer as before, as do an empty tree and a list with nothing to cut.
30. **Version parts past 2^53 are compared exactly, and text parts by code point** (owner ruling of
    2026-12-10, #316 G9 V1 / V4). `compareVersions('99999999999999999999',
    '100000000000000000000')` answered `0` (both rounded to 1e20) and now answers `-1`;
    `compareVersions('9007199254740993', '9007199254740992')` `0`, now `1`.
    `compareVersions('1.\uffff', '1.😀')` answered `1` (UTF-16 order) and now answers `-1`, the
    code-point order the Python package gives.
31. **The update record is read as the Python package reads it** (owner ruling of 2026-12-10, #316
    G9 U3 / U4). A `latest` or `checked_at` led by U+FEFF is unreadable; 0.40 trimmed the U+FEFF
    and answered from the record. A record nested deeper than 9,997 levels is unreadable; 0.40
    read any depth. `--update` keeps a U+FEFF before the index's version and in the installer's
    words, as the Python package does.
32. **The update record is written with mode 0600** (owner ruling of 2026-12-10, #316 G9).
    `--update` wrote `~/.bantamkit/update-check.json` at the umask (0644 under the usual 022);
    it now writes it 0600, as the Python package always has.
33. **`--mcp-report` prints a duration past 2^53 ms as the host wrote it** (owner ruling of
    2026-12-10, #316 G9 M4). Matched durations of `9007199254740993`, `9007199254740992` and
    `18014398509481985` ms printed `min=9007199254740992 p50=9007199254740992
    max=18014398509481984` (doubles) and now print `min=9007199254740992 p50=9007199254740993
    max=18014398509481985`, as the Python package does.
34. **The report's buckets keep two pairs apart when a part holds a NUL** (owner ruling of
    2026-12-10, #316 G9 P1). The `(session, tool)` and `(tool, outcome)` buckets were keyed by the
    two parts joined with a NUL, so `("a\0b", "c")` and `("a", "b\0c")` shared one; they no longer
    do. Only a direct call can reach it: no token a log yields holds a NUL.
35. **`--install`, `--install-hooks` and `--remove-hooks` refuse a host file that is not UTF-8**
    (owner ruling of 2026-12-10, #316 G9 D2 / D3): `<path> is not UTF-8, so this refuses to touch
    it`, as the Python package now says. A file holding `caf\xe9` was decoded with U+FFFD and
    rewritten (exit 0, the original bytes only in the backup; `--remove-hooks` said no hooks were
    installed); a UTF-16 file was refused as `not valid JSON`.
36. **A host file holding only a BOM is refused, not overwritten** (owner ruling of 2026-12-10,
    #316 G9 D4): `not valid JSON ... Unexpected UTF-8 BOM`, as the Python package says; `trim()`
    took it for empty and the file was replaced.
37. **A string holding U+2028 or U+2029 keeps the spaces after it** (owner ruling of 2026-12-10,
    #316 G9 D8). In a host file indented by four spaces or a tab, the re-indent rewrote the spaces
    after a literal U+2028 inside a string (another server's value changed); it no longer does.
38. **A `claude` on PATH that cannot be run is "not on PATH"** (owner ruling of 2026-12-10, #316 G9
    D10): Python's sentence, which names the fix; it was `could not run claude: spawnSync claude
    EACCES`.
39. **A host file nested more than 988 levels deep is refused** (owner ruling of 2026-12-10, #316
    G9 D12): `<path> is nested too deeply (more than 988 levels), so this refuses to touch it`.
    From about 1,550 levels it died with a `RangeError`; 989-1,550 levels were written, and are
    refused now, as the Python package refuses them. A file that is not valid JSON and nests past
    988 levels is refused as nested too deeply too, not as invalid JSON.
40. **A host directory that cannot be searched, and a parent that is a file, are refused**
    (owner ruling of 2026-12-10, #316 G9 D11 / D13): `cannot read <path>: EACCES ...` (`--remove-hooks`
    said no hooks were installed) and `cannot write <path>: EEXIST ...` (exit 1); both died with
    an uncaught `Error`. The OS text after the colon is each package's own (D14).
41. **A final release orders above its pre-releases** (#316; Python entry 166; numbered
    outside job A's full 60-74 range in the free 41-49). `compareVersions` orders `-alpha.N`
    < `-beta.N` < `-rc.N` < the release, and PEP 440's `aN` / `bN` / `rcN` the same; the update line,
    `--update` and the `npx`-cache kept-install guard read it. On 2d1ad9e4 `compareVersions("1.0.0-rc.1",
    "1.0.0")` was `1` (now `-1`) and `compareVersions("0.31.0", "0.31.0rc1")` `-1` (now `1`).
42. **Every JSON a host, a model or a tool pack hands in is read to 512 levels and no deeper**
    (#316, J103-AR M6; Python entry 167). Past 512 levels nothing is parsed, with the
    Python package's answer: an MCP frame is `-32700 Parse error`; a tool argument spelled as a JSON
    string stays that string; `chat()` throws `BantamError: chat response is nested too deeply (more
    than 512 levels), so this refuses to read it` (it read to the stack and threw `RangeError` from
    about 1,600 levels); `extractJson` throws `ValueError: output is nested too deeply (more than
    512 levels), so this refuses to read it` and `schemaError` answers `output was not parseable
    JSON: ` and that sentence; a `--mcp-report` line is counted unparsable; a shiftwork ledger line
    is skipped, so a deep brief line is no brief; a tool asset is refused, so a deep
    `shiftwork_clock_out` manifest gives clock-out's unreadable-shape refusal. And a frame the
    Python SDK's reader cannot read (a value inside more than 200 containers, pydantic-core's
    limit) is answered `-32600 Invalid Request` as it is there; the port read such a frame.
43. **Every encoding an XML part declares has one answer, and none escapes `extract`** (#316, J103-AR M3; Python entry 168). A declared name is resolved through CPython 3.12's
    registry, as the Python package resolves it, not through `TextDecoder`'s WHATWG labels: a
    single-byte codec is read through CPython's map (`koi8-r`, `iso-8859-9`, `tis-620` and the
    other labels the two registries share now read as the Python package reads them; `cp437`,
    `mac-roman` and every CPython-only name are read, where they threw `LookupError`); UTF-8
    under any of CPython's names is UTF-8; the GB18030 and EUC-KR labels are read as before
    (`ks_c_5601-1987` is read now; it threw); every other name is refused as `<file> is a zip but
    its <member> declares the encoding <label>, which this reader does not read`, where it threw
    `LookupError`: a WHATWG-only label CPython does not know (`x-cp1252`, `unicode11utf8`,
    `iso-8859-8-i`, ...), `iso-2022-jp`, `utf-16` under a name that is not expat's own (`utf16`)
    and the multi-byte names no WHATWG label shares. An optional relationships or styles part in
    such an encoding is skipped, as a broken one is.
44. **The install shape and `--install` answer as the Python package does where npm records
    the same evidence** (#316, J103-AY on J103-AR's F21 probes (3a), (3b), (3e); no Python
    answer moves). An https `resolved` origin whose project asked for it by URL
    (`"bantamkit-mcp": "https://…/x.tgz"` in its `package.json`) is refused in the reference's
    sentence (`this install records its origin as <url>, which is neither a package index nor a
    path on this machine, …`), where it was `registry`; a version range, or no spec, stays
    `registry`, and so does an `npm install -g` from a URL, which records no spec anywhere (the
    one ruling left). A build with no `package.json` above it is `checkout`, where it was refused.
    `--install <host>` from an install whose origin cannot be read (a git URL) writes this build's
    own `<node> <dist/cli.js>` outside an `npx` cache, as the reference writes its own command
    from a git install, where it refused with `--install could not tell how this install was
    made`; inside an `npx` cache it still refuses.
45. **The CLI of a build with no `package.json` beside it no longer dies with an uncaught
    `ENOENT`** (#316, J103-AR m2). `--install` needs the version only for an `npx`
    cache's kept install and no longer asks for it; a run that needs it (the server,
    `--update`) is refused in one sentence, exit 1, as the CLI's other refusals are:
    `bantamkit-mcp cannot tell its own version: there is no package.json at <path>, which every
    install and checkout of this package has`. It printed Node's stack. The Python package reads
    its version from its own source and cannot reach this state.
46. **An OS error the errno table did not carry reads as CPython's on macOS, and the code is
    no longer printed twice** (#316, J103-AR m1). Every errno CPython 3.12 names on macOS
    is in the table now (86 added, generated from `errno.errorcode` and `os.strerror` on macOS 27:
    `EDQUOT`, `EXDEV`, `ETXTBSY`, `EBUSY`, `EAGAIN` and the rest), so an `--install` write on a
    full quota prints `[Errno 69] Disc quota exceeded: '<p>'` as the Python package does, where it
    printed `[Errno 69] EDQUOT: EDQUOT: disk quota exceeded, open '<p>': '<p>'`; `ECONNRESET`,
    `ETIMEDOUT` and five more name CPython's `OSError` subclass. Elsewhere (Linux, unmeasured here)
    an errno outside the table prints libuv's description once, without the code and call.
47. **`repoMap` refuses an ill-typed option in one sentence** (#316, J103-AR m4; Python
    entry 169). An option that is not a number (`budget: '3'`, `damping: []`, `iterations: {}`),
    a NaN or infinite `iterations`, a NaN `perFile` and a `damping` that leaves a rank NaN or
    infinite throw the Python package's `TypeError` sentence where it answered (coercing the
    value, running no rounds or ranking a file at NaN).
48. **The XML seam's undefined-entity and unclosed-literal words are expat's** (#316,
    J103-AR m3). `parseXml` of `<a>&d;</a>` (or the reference in an attribute) throws
    `undefined entity`, where it said `undefined entity: &d;`; an entity or other declaration
    literal whose quote is never closed throws `unclosed token`, where it said `unterminated
    declaration`. Not visible through `extract`, which words both as the file's `not well-formed
    XML` sentence on both packages.

50. **A checkpoint path of `''`, `.` or `./` takes no lock** (#351 item 7). Entries 50
    to 56 are the Python package's entries 120 to 126, the same change on the same input. `clockOut`
    on the working directory took `<cwd>.lock` in its PARENT before the read refused the path:
    when another writer held a file of that name it waited `LOCK_WAIT_MS` (5 s) and answered
    `checkpoint locked by another clock-out, nothing written: <parent>/<cwd>.lock`, and otherwise
    created and removed that file. It now answers `checkpoint unreadable: [Errno 21] Is a
    directory: '.'` at once, the answer it gave without such a file, and touches nothing outside
    the directory. `draft` with `checkpoint` `.` or `./` answers `checkpoint . already exists;
    shiftwork_draft never overwrites a job` at once, where it answered the lock sentence.
51. **A lock whose holder line cannot be written is removed** (#351 item 5). When writing the pid
    into a new `<checkpoint>.lock` failed (`ENOSPC`, `EIO`), `clockOut` and `draft` raised
    `Error: ENOSPC: no space left on device, write` and left the lock behind, so every writer was
    refused for the next 30 s. The lock is now removed and the call is refused with nothing
    written (entry 300).
52. **A lock is judged by its holder first** (#351 item 2). A lock now holds
    `<pid>\n<host>\n<16 hex>\n` (0.40 wrote `<pid>\n`; the first line is still the pid). A lock
    that names this host and a pid no process holds (`kill(pid, 0)` answers ESRCH) is a dead
    holder's and is taken over at once, where 0.40 waited 5 s and answered `checkpoint locked
    by another clock-out, nothing written: <lock>` for the 30 s after the holder died. Any other
    lock is judged by its age, as before. A 0.40 lock (`<pid>\n`) whose pid is alive on this host
    is given ten stale windows (5 minutes), where 0.40 took it over after one (30 s): between the
    two, `clockOut` now answers the lock sentence. Windows never asks about a pid (age alone).
53. **A writer whose lock was taken writes nothing** (#351 item 3). A clock-out whose lock was
    taken over while it ran (it was frozen past the window, or a 0.40 waiter took it) renamed
    its checkpoint over the other writer's, answered `ok`, and then removed the OTHER writer's
    lock. It now answers `checkpoint lock lost to another clock-out, last log line uncommitted:
    <lock>` (a new sentence), writes no checkpoint, marks its accounting line `uncommitted` as a
    failed write does (so the retry is accepted), and leaves the other writer's lock. A stale lock
    is taken over by one waiter at a time (`<lock>.steal`, created exclusively), so two waiters
    no longer both hold it: 8 processes on a dead holder's lock lost 6 of 8 updates on 0.40.0.
    The check and the rename are two steps: on one host a holder frozen between them keeps its
    lock (entry 57); a holder on another host sharing the directory (NFS) frozen there past
    30 s can still overwrite the writer that took its lock (`docs/shiftwork.md`, *Known limits*).
54. **A clock-out longer than 30 s keeps its lock** (#351 item 4). The holder refreshes the lock's
    mtime every 10 s from a thread of its own; another writer now waits and answers the lock
    sentence, where 0.40 took the lock over after 30 s and one of the two updates was lost. A
    holder that is stopped (Ctrl-Z, a debugger, a paused VM) stops refreshing too; on its own host
    it keeps the lock for ten windows (5 minutes, entry 57), on another host for one.
55. **A killed writer's temp file is removed** (#351 item 6). Under the lock, `clockOut` and
    `draft` remove `<checkpoint>.<pid>.<8 hex>.tmp` files of their own checkpoint whose writer's
    pid is gone or that are older than 30 s; 0.40 left them forever. Another checkpoint's temps,
    names off that pattern and directories are left alone.
56. **The checkpoint is fsynced before it is renamed** (#351 item 1). `clockOut` and `draft`
    fsync each temp before the rename and the directory after it (POSIX; Windows syncs the file
    only), so a power cut after the rename no longer leaves an empty checkpoint where the drive
    honours a flush (libuv's `F_FULLFSYNC` on macOS). An fsync that fails answers
    `checkpoint unwritable, last log line uncommitted: [Errno 5] Input/output error: '<path>'`,
    the sentence a failed write already gave, and the checkpoint is unchanged.
57. **A live holder on this host is not taken by its age** (#351; the Python package's entry
    127). A lock naming this host and a pid that is alive was taken over once it was older than 30
    s, so a holder frozen (Ctrl-Z, a debugger, a paused VM) after its last check and before its
    rename overwrote the update of the writer that took it: both answered `ok` and one update was
    gone (7 of 8 trials). Such a lock is now waited on for ten stale windows (5 minutes)
    since its holder last refreshed it; each writer answers `checkpoint locked by another clock-out,
    nothing written: <lock>` after 5 s, as for any held lock. Past the ten windows it is taken as a
    pid reused by another process, and the taker removes the old holder's temp before it reads, so
    the holder, if it wakes, answers `checkpoint lock lost to another clock-out, last log line
    uncommitted: <lock>` and writes nothing. That sentence also replaces `checkpoint unwritable,
    last log line uncommitted: [Errno 2] No such file or directory: '<checkpoint>'`, which named the
    checkpoint as missing when it was the holder's own temp that had been removed.
58. **A file beside the checkpoint that is not a lock is never removed** (#351; the Python
    package's entry 129). A checkpoint named `yarn` takes `yarn.lock` as its lock, so
    `clockOut('yarn', ...)` or `draft(checkpoint='yarn')` beside a user's `yarn.lock` (or
    `Cargo.lock`, `Gemfile.lock`, `flake.lock`) older than 30 s judged it a dead writer's lock and
    DELETED it, then went on (0.40 did the same); a fresh one made it wait 5 s and answer
    `checkpoint locked by another clock-out, nothing written: <lock>`. A lock path holding text no
    clock-out writes (anything but empty, `<pid>\n`, `<pid>\n<host>\n<16 hex>\n` or a prefix of one
    being written) is now refused at once and left as it is: `checkpoint lock is a file no clock-out
    wrote, nothing written: <lock>` (a new sentence), from `clockOut` and `draft` alike.
59. **A draft to an existing job spelled with a trailing slash is refused** (#351; the
    Python package's entry 130). `draft({ checkpoint: 'cp.json/', write: true })` beside an existing
    `cp.json` overwrote that job (0.40 did too): the existence test saw no `cp.json/` (ENOTDIR)
    while the rename landed on `cp.json`. It now answers `checkpoint cp.json/ already exists;
    shiftwork_draft never overwrites a job`, the answer `cp.json` gets, and writes nothing.

60. **The hook's auto-compact report is cut at 600 code points, not 600 UTF-16 units** (#316,
    J103-A2; `docs/porting.md` job62 row 7, a defect). `PostToolUse` after a `memory_save` that
    compacts puts the first 600 code points of the compact report into `additionalContext`, and
    the hook log's `out` holds the first 400, as the Python package does: every astral character
    before the cut cost one character. Over a project directory named with eight emoji (16 facts,
    `--index-budget 300`): `additionalContext` 659 code points before, 667 now; `out` 392 before,
    400 now.
61. **The hook log's prompt fingerprint counts code points** (#316): `chars` in the
    `UserPromptSubmit` record is `[...prompt].length`, as the Python package's `len(prompt)`, not
    `prompt.length`. A 62-code-point prompt holding three emoji: 65 before, 62 now; `sha256` and
    `bytes` do not change.
62. **The hook log's `nativeError` is CPython's OS sentence** (#316; job62's ruled
    difference superseded). A `SessionStart` export into a directory that is not there
    (`CLAUDE_COWORK_MEMORY_PATH_OVERRIDE`) logs `[Errno 2] No such file or directory: '<dir>/alpha.md'`,
    as the Python package does, where it logged `ENOENT: no such file or directory, open
    '<dir>/alpha.md'`. Every hook log line that holds a caught file-system error (`warn`, `error`,
    `reason`) is spelled the same way.
63. **A hook cwd holding a NUL logs CPython's `ValueError`** (#316; the owner's G7-2
    ruling of 2026-12-10 superseded). `SessionStart` warns `lstat: embedded null character in
    path` (twice), `UserPromptSubmit` logs `ValueError: lstat: embedded null character in path`
    and `Stop` dream-skips with that text, as the Python package does; they logged `[Errno 0]
    ERR_INVALID_ARG_VALUE: The argument 'path' must be a string, Uint8Array, or URL without null
    bytes. Received '…'` (on `UserPromptSubmit` as an `OSError`). The exported `pyResolve` raises
    that `ValueError` for a path holding a NUL (`stat: …` when a symlink loop comes first), where
    it answered the path.
64. **`--install`, `--install-hooks` and `--remove-hooks` give CPython's OS text in a refusal**
    (#316; the owner's D14 ruling of 2026-12-10 superseded). After `cannot read <path>: `,
    `cannot write <path>: ` and `cannot back up <path>: ` the text is the Python package's:
    `[Errno 13] Permission denied: '<path>'` for a host file at mode 000 (it was `EACCES:
    permission denied, open '<path>'`), and for a directory that cannot be searched (`…, stat
    '<path>'`); `[Errno 21] Is a directory: '<path>'` for a host file that is a directory (`EISDIR:
    illegal operation on a directory, read`); `[Errno 17] File exists: '<dir>'` for a parent that
    is a file (`EEXIST: file already exists, mkdir '<dir>'`); `[Errno 13] Permission denied:
    '<path>.backup-<date>'` for a read-only directory, naming the backup only (`EACCES: permission
    denied, copyfile '<path>' -> '<path>.backup-<date>'`).
65. **`install` refuses a command that is not a string or args that are not a list** (#316): `TypeError: install takes the command as a string and its args as a list`, the
    sentence the Python package now raises too (*Changed (Python)*, entry 155), after the
    unknown-host check. `install("cursor", "/x", null)` threw `TypeError: args is not iterable`,
    `install("cursor", "/x", "ab")` `TypeError: args.join is not a function`, `install("cursor",
    null, [])` wrote `"command": null`, and `install("claude", "/x", null)` threw `args is not
    iterable`.
66. **`memory_compact` and `memory_dream` name one restore command** (#316): their
    `tools/list` descriptions name only `` `bantamkit-memory restore <name>` ``, and no longer
    `` `python -m bantamkit.memory restore <name>` `` beside it (the descriptions are shared with
    the Python package, *Changed (Python)*, entry 156). The `tools/list` answer line is 61,499
    bytes where it was 61,609, and the vendored `assets/` 307,464 bytes where they were 307,574.
67. **`Memory.recall()` with no argument refuses as a missing query** (#316, C8): the
    query defaults to `null`, so an untyped JavaScript caller's `recall()` throws
    `MemoryValidationError: memory_recall needs a query or a file.`, the Python package's answer
    to `recall()`. On ebd8ae65 it threw `TypeError: Cannot read properties of undefined (reading
    'replace')`.
68. **Test seams leave the public signatures** (#316, C7; types only, but one). The
    declared `MemoryOptions` no longer has `today` or `now`, `ClockOptions` (`clockIn`,
    `clockOut`) no longer has `now` or `lockWaitMs`, and `MemoryStore.save` no longer takes a
    ninth `dupExempt` parameter, as the Python package's public signatures never had them. An
    untyped caller that still passes `today` / `now` to `Memory` or `now` / `lockWaitMs` to the
    clock calls is answered as before. **A ninth argument to `MemoryStore.save` is now ignored:**
    a save that named the fact it duplicates there was `saved` on ebd8ae65 and is now
    `duplicate` (`similar` names that fact), as the Python package's public `save` answers.
69. **Nested JSON past 512 levels reads as the Python package reads it** (#316, F11):
    `parseJson` stops at the 513th opener with the RangeError it threw past its stack (about 1,562
    levels cold). So a queries sidecar nested 513 levels or more is read as malformed (no queries;
    it was read up to the stack), as are the hook's previous-prompt transcript line, a retention
    line and the skill catalogue's state file at that depth. The hand-written readers (the LLM
    client, `schemaError`, the host installer, the MCP report and the MCP server's argument and
    message reads) keep reading to the stack.
70. **A checkpoint nested more than 512 levels is refused in one sentence** (#316, F11):
    `checkpoint is nested too deeply (more than 512 levels), so this refuses to read it`, the
    sentence the Python package now answers too (*Changed (Python)*, entry 157). On ebd8ae65 a
    checkpoint nested 2,000 levels was read (and the schema answered) and one nested 9,996 or
    20,000 levels threw `RangeError: Maximum call stack size exceeded`.
71. **An update record or a package-index answer nested more than 512 levels is refused** (#316, U7): the record is `unreadable` (it was read up to 9,997 levels) and `--update`
    refuses the index's answer as not JSON (an npm answer nested 513 levels or more was read on
    ebd8ae65, `0.41.0`, at any depth up to 100,000 measured). The Python package answers the same
    (*Changed (Python)*, entries 158 and 159).
72. **An API key no HTTP header can carry is refused** (#316, L11): `chat` throws
    `BantamError: invalid API key: it must be non-empty printable ASCII (tabs allowed) that does
    not end in a space or tab; nothing was sent` before the first attempt, the Python package's
    sentence (*Changed (Python)*, entry 160).
73. **The document reader's MIME and XML edges answer as the Python package's** (#316, J103-A4,
    J102-A U5 and U6 (a), (b), (c), (e); measured on e02a96dd, the branch base). A `.mht` / `.eml`
    part's type is read off its `Content-Type` as CPython's `email` (`policy.default`) renders it,
    so an RFC 2047 encoded word (`text/=?utf-8?q?plain?=`) is `text/plain` and read, and UTF-8 bytes
    after the type are decoded (`text/plainé`, where they were `text/plainÃ©`); the multipart
    boundary is that header's `boundary` parameter with comments dropped and RFC 2231 decoded
    (`boundary=b (c)` is `b`, `boundary*=utf-8''b` is `b`), so the parts are read where the file was
    refused as carrying no text. A header the parser cannot parse raises `DocumentReadError: <name>
    is a MIME message but one of its headers cannot be parsed, so this reader cannot read it`
    (*Changed (Python)*, entry 161), where a multipart's own such header was read and a `charset`
    one threw `IndexError`. In an XML part expat converts to UTF-8 as it reads (UTF-16, ISO-8859-1,
    windows-1252 and any label but `UTF-8` and `US-ASCII`), a markup-declaration literal whose byte
    1,024 (or 2,048, …) is `&` is refused as not well-formed, as expat's default handler refuses
    it. And the reader's seams: `pyInt` is exact past 2**53 (a BigInt), a `<?XML?>` processing
    instruction is refused in expat's words for its case and place, and a missing zip member's
    message is quoted as `KeyError`'s.
74. **A repo map `files` entry ending in `/` is read as the file** (#316, J102-A U2): the
    separator is dropped, as `PurePath` drops it, so `files: ['a.py/']` stats `a.py` and counts its
    size under `unknown-language`, the Python package's answer. On e02a96dd it was stat'ed as
    `a.py/` (`ENOTDIR`, size 0).

Entries 75 and 76 come with the grants config read moving to one reader on both packages (owner
ruling R5, #316):

75. **A grants config path holding a NUL is refused as not a list of paths.** `extra_stores:
    [g<NUL>]` raised `OSError: [Errno 0] ERR_INVALID_ARG_VALUE: The argument 'path' must be a
    string, Uint8Array, or URL without null bytes. ...` out of `loadGrants`; it is now
    `MemoryValidationError: invalid memory config <path>: extra_stores must be a list of paths`, the
    Python package's answer since J89-5d (a crash is a bug).
76. **A grants config nested deep enough to overflow the stack is refused by name.** A flow
    sequence nested 20,000 deep (from about 4,400 levels, measured once) was `invalid memory config
    <path>: Maximum call stack size exceeded`; it is now `... a nested sequence is outside this
    reader`, as every shallower nesting already was. The reader no longer recurses.

Entry 77 comes with the same store change on both packages (#316, J102-A F5):

77. **A fact file whose `name` is a list or a mapping is malformed.** `name:\n- a\n- b` was read
    and printed as `a,b` (the index line `- [[a,b]] (project) — d`), and a mapping as `[object
    Object]`; it is now `malformed fact file seq.md: name is not a scalar`, thrown where any
    malformed fact file is (`listFacts`, `lint`, `compact`, `recall`) and reported as a skipped file
    where one is (`save`, the hot index, the recall tool), as the Python package does. A scalar `name` is still read.
78. **The fact codec reads back what it writes**, as the Python package now does (its
    entries 201-202): a description, link or keyword ending in `---` (the reader took that line's
    end for the closing fence: the file was then refused as `malformed fact file <name>.md: 'type'`,
    or `link---` read back as `link`), and a hand-written key holding a list or mapping below one
    level, a collection inside a list, a nested multi-line or wrapped scalar, or a key outside
    `[A-Za-z_][A-Za-z0-9_-]*`, each of which a save updating the fact wrote and every later read
    refused. A lone surrogate escape (`"\ud800"`) at any depth of a hand-written key now reads as
    U+FFFD, as the Python package always read it; it was normalised at the top level and in a
    top-level list only. A `SKILL.md` frontmatter is read as before.
79. **A refused grants config is said to the user** (owner ruling 2026-12-12), as the
    Python package now says it (its entry 203): the session-start hook, and a prompt in a session
    that has not been told, return one `systemMessage` naming the config file and the reader's
    reason; the prompt still recalls nothing; `bantamkit_status` reports a config refused since
    start. The hooks were silent before, on both packages.
80. **`FactParseError` is named `FactParseError`**. Its `name` was the inherited `Error`,
    so `String(e)` and a stack began `Error: expected 3 parts from split('---\\n', 2), got 1`; they
    now begin `FactParseError: `, as the Python package names the class. `instanceof` and the
    message are unchanged. (The generated Python class's `name` attribute moved alike.)
81. **A fact file whose `description` or `type` is a list or a mapping is malformed, and so is one
    whose `links` is a number or `true`**, as the Python package (its entry 204):
    `description:\n- a\n- b` was printed as `a,b` and a mapping as `[object Object]`, `type:
    [project]` passed `lint`, and `links: 5` threw a `TypeError` out of every read and `save`. Now
    `malformed fact file <file>: description is not a scalar` (`type is not a scalar`, `links is not
    a list`).
82. **A fact is not written when its frontmatter would not read back**, as the Python
    package (its entry 205): `formatFact` refuses `{}` at any depth, a list or mapping inside a key
    the store owns, and a root key that is an array index, each in a `cannot emit ...` sentence. Each
    was written, then refused by every read.
83. **Reply-native is sent beside a refused grants config's notice**, as the Python
    package (its entry 206): it was recorded as sent and never printed.
84. **The grants config reader refuses what it misread**, as the Python package (its entry
    207): an unsupported double-quoted escape, an anchor, alias or tag opening a value or item, a
    nested sequence item and a `-` before a no-break space, each read as a path before.

90. **`rank` answers as the Python package** (#316 G11 X1, J103-D2; direction Python's, accepted
    as Q10 on 2026-12-11; `experiment.ts` is the one source both packages run). Over
    `rank(entries, 'minimize')`: an entry without `score` was ranked as if it scored 0 (`[{"id":
    "b", "score": "-1", ...}, {"id": "a", "sha": "x"}]`) and now throws `KeyError: 'score'`; an
    entry without `id` threw `TypeError: b is not iterable` and now throws `KeyError: 'id'`; ids
    `2` and `1` threw `TypeError: a is not iterable` and now sort as numbers (`1`, then `2`); a
    list entry (`[[1], {...}]`) was ranked and now throws `TypeError: list indices must be
    integers or slices, not str`; a `null` entry threw `TypeError: Cannot read properties of null
    (reading 'score')` and now throws `TypeError: 'NoneType' object is not subscriptable`; a
    string id tied with a numeric id threw `TypeError: a is not iterable` and now throws
    `TypeError: '<' not supported between instances of 'int' and 'str'`. Shift work validates its
    entries before ranking, so only a direct caller of `rank` sees these.
91. **`assetsRoot()` and every asset loader read `BANTAMKIT_ASSETS` as the Python package does**
    (#316 G11 A1, J103-D3; `assets.ts` is the one source both packages run). The override is
    spelled as `pathlib` spells it: `/x//y/` and `/x/y/.` now give `/x/y` (they were returned
    verbatim), and a `..` is kept and resolved by the OS, through a symlink if there is one (Node's
    `path.join` dropped `link/..`, so a pack Python could not find was read). A loader over a
    directory it cannot search now throws `PermissionError: [Errno 13] Permission denied: <path>`,
    where it said `<kind> asset not found: <path>`. `assetsRoot()` is still a string (JS has no path
    type; ruled Q3b).
92. **`loadTool` over a manifest without a key, or that is not an object, throws as the Python
    package does** (#316 G11 A2). It returned a tool whose fields were `undefined`; it now
    throws `KeyError: 'name'` (or `'description'`, `'parameters'`), `TypeError: list indices must be
    integers or slices, not str` for a list, `TypeError: string indices must be integers, not
    'str'` for a string, and `TypeError: '<type>' object is not subscriptable` for `null` or a
    number (`NoneType`, `int`, `float`, `bool`).
93. **A JSON asset is read as CPython's `json` reads it** (#316 G11 A3). `NaN`,
    `Infinity` and `-Infinity` are read (they were a `SyntaxError`); an integer past 2**53 is the
    exact `BigInt` (it was rounded: `12345678901234567890` read `12345678901234567000`); a
    malformed asset still throws a `SyntaxError`, now with CPython's sentence (`Unexpected UTF-8 BOM
    (decode using utf-8-sig): line 1 column 1 (char 0)`, `Expecting value: line 1 column 10 (char
    9)`, `Extra data: line 1 column 10 (char 9)`) where it had V8's. The class name stays
    `SyntaxError` until `shiftwork.ts` reads the refusal as `PyJSONDecodeError`; an asset nested
    100,000 levels deep still throws `RangeError` (J103-A3's depth limit).
94. **A pack contract line YAML refuses is refused** (#316 G11 C3, J103-D4; `contractdoc.ts` is
    the one reader both packages run). `extra: a: b` read `"a: b"` and now throws
    `ContractParseError: line 91 has ': ' or a final ':' inside a plain value, which is outside this
    reader`; `extra:<TAB>"v"` read `"v"` and now throws `line 91 has a tab outside a double-quoted
    value or a comment, which is outside this reader`; `extra: a<U+2028>b` read `"a b"` and now
    throws `line 91 holds U+2028, a YAML line break, outside a double-quoted value, which is outside
    this reader`. The same family, each refused in one sentence naming the line: a tab anywhere
    outside a double-quoted value or a comment (a tab-only line included); U+0085, U+2028 or
    U+2029 outside a double-quoted value (in a comment too: YAML ends the comment there); a
    character YAML does not allow (`holds U+0007, a character YAML does not allow`); a plain value
    opening with `-`, `?` or `:` and a space, or with `%`, `@`, `` ` ``, `,`, `]` or `}` (`opens the
    value with the YAML indicator '-'`); `extra: #x`, which read `"#x"` (YAML reads a comment, so an
    empty value); a key over 1024 characters (`has a key over 1024 characters`); a line opening with
    `- ` or `? `, a key holding ` #`, a line of no-break spaces, and a UTF-8 BOM before a comment
    line (`is not a root "key: value" entry`); `"\U00110000"`, which threw `RangeError: Invalid code
    point 1114112` (`has a malformed \U escape`). A contract both packages refused before may now
    name an earlier line. A key and a plain value are stripped of spaces only (a trailing no-break
    space is kept, as YAML keeps it).
95. **`loadContract(name)` builds the path as the Python package does** (#316 G11; the
    asset loaders' A1 mechanism). `loadContract('nothere/../default')` read the pack's
    `contracts/default.yaml` (`path.join` dropped `nothere/..`) and now throws `AssetNotFound:
    contract asset not found: <pack>/contracts/nothere/../default.yaml`, the OS refusing the
    missing directory; `loadContract('/nonexistent/x')` named `<pack>/contracts/nonexistent/x.yaml`
    and now names `/nonexistent/x.yaml` (an absolute name replaces the pack, as `pathlib` joins).
96. **A contract template holds `{name}` fields only, and the refusal names the template** (#316
    G11 C6, J103-D5; `contractrender.ts` is the one renderer both packages run). The refusals
    `contract template wants field 'nope'` and `unmatched '{' in contract template` are now
    `contract template 'parse_error' wants field 'nope'` and `contract template 'parse_error' has
    an unmatched '{'` (the key read); a lone `}`, which was printed (`got } D`), is refused
    `contract template 'parse_error' has an unmatched '}'`.
97. **A non-string detail is spelled as Python's `str()`** (#316 G11 C7).
    `documentError(null)` answered `error: null` and now `error: None`; `true` `True`; `['a', 1]`
    `a,1` and now `['a', 1]`; `{a: 1}` `[object Object]` and now `{'a': 1}`. The same in
    `parseErrorMessage`, `toolFailed`, `documentPage`, `documentOffsetPastEnd`,
    `bantamkitReadUnknownPart`, `schemaRetryFeedback`, `validationErrorMessage` and the
    `documentManifest` lines. A number is the JSON number (`2.0` is `2`: JS holds no float `2.0`,
    a difference the platform forces).
98. **A record missing a key, or holding a value Python cannot use, throws as Python raises**
    (#316 G11 C8). `documentManifest` printed a default where Python raised: an omission
    without `size` printed `0 bytes` and now throws `KeyError: 'size'` (without `where` / `what`
    the same, `'where'` / `'what'`); an `unread-page` omission with `show_ops: 'x'` printed `ran
    NaN ... operator(s)` and now throws `ValueError: invalid literal for int() with base 10:
    'x'` (`null`: `TypeError: int() argument must be a string, a bytes-like object or a real
    number, not 'NoneType'`); a part without `rows` threw `TypeError: Cannot read properties of
    undefined (reading 'length')` and now `KeyError: 'rows'`; an omission without `subject` threw
    `BantamError: contract template wants field 'subject'` and now `KeyError: 'subject'`;
    `bantamkitReadUnknownPart('x', 'd', ['a', 1])` answered `... it has: a, 1, ` and now throws
    `TypeError: sequence item 1: expected str instance, int found`. The error is a JS `Error`
    whose `name` is the builtin class's (`KeyError`, `TypeError`, `ValueError`, `IndexError`,
    `AttributeError`, `OverflowError`) and whose `message` is CPython's text.
99. **The contract module gains nine of the sentences only the Python package rendered** (#316
    G11, J102-C row 17): `schemaInstruction`, `critiqueFeedback`, `jsonAnswerRetry`,
    `loopNote`, `loopWarn`, `documentUnknown`, `documentPaste`, `toolArguments` and
    `toolArgumentTypes` in `dist/contract.js`, with `fillTemplate`, each answering as
    `bantamkit.contract` answers. They are module-internal: the package's `exports` map and
    `index.ts` do not name them (they are not the agent API). `render_evidence` is not ported
    yet (it reads the Python `Message` dataclass; job G).
100. **`extractJson` with no JSON in the text throws an error named `ValueError`** (#316 G11 C10; CPython's builtin name). `extractJson('')` threw `PyValueError: no JSON object found
    in output` and now `ValueError: no JSON object found in output`; it is still an instance of
    `PyValueError` (a subclass).
101. **A pattern with incompatible inline flags is refused in CPython 3.12's words** (#316 G11). `{"pattern": "(?au)x"}` was refused `... is not a regular expression: bad inline
    flag: flags 'a', 'u' and 'L' are incompatible` and now `... bad inline flags: flags 'a', 'u'
    and 'L' are incompatible`, as `re` says it.
102. **A fenced block whose body starts with U+FEFF keeps it** (#316 G11, J103-D6; `str.strip`
    does not strip U+FEFF). `schemaError('```json\uFEFF"x"```', {})` read the string `"x"` and now
    answers `output was not parseable JSON: no JSON object found in output`, as the Python package
    does; an object or array in such a block is still found (by `extractJson`).
103. **A path of exactly two separators keeps both, as `pathlib` does** (#316 G11, J103-D8;
    `posixpath.splitroot`: `//` is a root of its own, one or three or more separators are `/`).
    The npm package read `//` alone as `/`, and every path built on it followed; POSIX only.
    `pyJoin('//')`, `pyParent('//')` and `pyExpanduser('//')` answered `/` and now `//`;
    `pyJoin('//', 'facts')` `/facts` and now `//facts`; `pyJoin('/x', '//')` `/` and now `//`.
    Through the product: with `BANTAMKIT_ASSETS=//` (or `//.`, `//./`) `assetsRoot()` answered `/`
    and now `//`, and `loadToolAsset('absent')` threw `tool asset not found: /tools/absent.json`
    and now `... //tools/absent.json` (`loadTool`, `loadSkill`, `loadSchema`, `loadContract`
    the same); with `BANTAMKIT_MEMORY_DIR=//` `resolveProjectStore().path` was `/` and is now
    `//`; `status('//')` (shift work) answered `checkpoint unreadable: [Errno 21] Is a directory:
    '/'` and now `'//'`; `bantamkit-memory status --store //` named the store `/` and now `//`.
    Every other spelling answers as before (`///a` is `/a`, `//a` was already `//a`). The Python
    package's answers do not move.
104. **`parseContractDocument` splits a text at `\r\n`, `\r` and `\n`, as `loadContract` reads a
    file** (#316 G11, J103-DX, review finding F1; CPython's universal newlines, which `loadContract`
    already applied through `pyReadText`). Since J103-D4 the reader split at `\n` only, so a CRLF
    text kept the `\r`: `parseContractDocument('a: v\r\nb: w')` answered `{a: 'v\r', b: 'w'}` and
    `'a: "v"\r\nb: w'` threw `ContractParseError: line 1 has content after the closing quote, which
    is outside this reader`; both now answer `{a: 'v', b: 'w'}`, as before J103-D4. A lone `\r`
    now breaks a line too: `'a: v\rb: w'` threw `line 1 has ': ' or a final ':' inside a plain
    value, ...` (before J103-D4 it read `{a: 'v\rb: w'}`) and now answers `{a: 'v', b: 'w'}`, the
    mapping `yaml.safe_load` reads. `loadContract`'s answers do not move; the Python package does
    not publish the reader (`load_contract` reads as before).
105. **An int token past 4,300 digits is refused as CPython's `json` refuses it** (#316 G11,
    J103-DX, review finding F3; CPython's default `sys.int_max_str_digits`, which `json.loads` and
    `raw_decode` apply at the token). The package read such an int as a BigInt where the Python
    package raised `ValueError`. `extractJson('{"a": <5,000 digits>}')` returned the object and
    now throws `ValueError: Exceeds the limit (4300 digits) for integer string conversion: value
    has 5000 digits; use sys.set_int_max_str_digits() to increase the limit`;
    `schemaError('{"a": <5,000 digits>}', {type: 'object'})` answered `null` and now `output was
    not parseable JSON: Exceeds the limit (4300 digits) ...`; `schemaError(<5,000 digits>, {})`
    answered `null` and now `output was not parseable JSON: no JSON object found in output`;
    `schemaError('[<5,000 digits>]', {type: 'array', items: {type: 'string'}})` answered `JSON
    does not match schema at '0': 1111…` and now the `Exceeds the limit` sentence; `loadToolAsset`,
    `loadTool` and `loadSchema` over an asset holding such an int returned it as a BigInt and now
    throw that `ValueError`; `rawDecode` the same. 4,300 digits are read as before, a number with a
    fraction or an exponent is a float as before, and a malformed text before the int keeps its
    `Expecting ...` sentence. The other readers of `pyjson` keep reading such an int (not moved).
106. **A caller schema only `jsonschema`'s metaschema refuses is refused here too** (#316 G11,
    J103-DX, review finding F4 (ii); the schema check is written once, `schemacheck.ts`).
    `schemaError('{"a": 1}', {title: 3})` answered `null` (valid) and now throws
    `PyJsonSchemaUnsupported: jsonschema seam: the schema: title must be a string, got int`;
    `{prefixItems: []}` `... prefixItems must be a non-empty array`; `{dependentRequired: {a: ['b',
    'b']}}` `... dependentRequired/a must have unique items, got 'b' twice`; the same for
    `description`, `$comment`, `examples`, `readOnly`, `writeOnly`, `deprecated`,
    `contentMediaType`, `contentEncoding`, `contentSchema`, `$vocabulary` and `$recursiveAnchor`,
    each from the first dialect that types it, at any depth. `checkSchema` throws the same, and a
    shift-work plan whose accounting schema is such a schema is answered as a schema the check
    refuses, as the Python package answered it. A schema refused already for another keyword is
    refused for the first keyword in its order the check refuses (`{title: 3, minLength: -1}`
    names `title`).
107. **A `$ref` cycle is answered, not thrown** (#316 G11, J103-DX, review finding F4 (iv)).
    `schemaError('null', {$ref: '#'})` threw `RangeError: Maximum call stack size exceeded` and
    now returns `the schema refers back to itself without moving into the output (a $ref cycle such as {"$ref": "#"}), or nests deeper than this validator follows, so no output can be checked against it`, as the Python package does; a schema nested past the stack returns the
    same. Any other `RangeError` still escapes.
108. **`pyWithSuffix` on a path with no name throws CPython's `ValueError`** (#316 G11,
    the driver's row 1). `pyWithSuffix('/', '.t')` returned `/` (likewise `''` and `.` as `.`, `//`
    as `//`) and now throws `ValueError: PurePosixPath('/') has an empty name` (a
    `PyBuiltinValueError`), as `PurePath.with_suffix` raises; `winWithSuffix` the same in the
    Windows flavour (`PureWindowsPath('C:/') has an empty name`). No caller in the package passes
    such a path.
109. **`bantamkit-memory`'s read commands no longer create the store's directories, and a store at
    the filesystem root is refused in the Python package's sentence** (#316 G11, the
    driver's row 2). `status`, `list`, `lint`, `archived` and `candidates` without `--apply` read a
    store that is not there as empty and make nothing (they made its directories first). A write at
    `/` (`compact --store /`) said `memory store could not be created: /; the directory is not there
    ...` and now says `memory store is not writable: /: Read-only file system; the directory exists
    but cannot be written to, so nothing was written` (the strerror is the filesystem's), as the
    Python package does: `pyMkdirParents` is CPython's `Path.mkdir(parents=True, exist_ok=True)`,
    one `mkdir` at a time, where Node's recursive `mkdirSync` reported ENOENT in place of EROFS.

300. **A lock that cannot be written refuses the call** (#351; the Python package's entry
     131). When the pid line could not be written into a new lock (`ENOSPC`, `EIO`, `EDQUOT`), entry
     51 removed the lock and went on UNLOCKED, landing `ok` when the checkpoint write then
     succeeded, with no protection from a writer that did hold the lock. `clockOut` and `draft` now
     answer `checkpoint lock unwritable, nothing written: <lock>` (a new sentence) and write
     nothing. A disk that is full refuses the lock's create itself, which still goes on to the write
     that names the cause: `checkpoint unwritable, last log line uncommitted: [Errno 28] No space
     left on device: '<checkpoint>'` and, for an immutable checkpoint, `... [Errno 1] Operation not
     permitted: '<checkpoint>'`, both unchanged (measured on a full 2 MB HFS+ volume and with
     `chflags uchg`).
301. **A checkpoint path that names a directory takes no lock** (#351; the Python package's
     entry 132). Entry 50 for `..`, `a/..`, an existing directory and a link to one: `clockOut` took
     `<parent>.lock` beside the directory and swept that directory for temps before the read refused
     the path, so a held file of that name made it wait 5 s and answer `checkpoint locked by another
     clock-out, nothing written: <lock>`. It now answers `checkpoint unreadable: [Errno 21] Is a
     directory: '..'` at once, the answer it gave otherwise, and touches nothing; `draft` answers
     its `already exists` at once. A draft to `a/..` where `a` did not exist wrote its briefs and
     then answered `checkpoint a/.. unwritable: [Errno 21] Is a directory: 'a/..'`; it now answers
     `checkpoint a/.. already exists; shiftwork_draft never overwrites a job` and writes nothing.
302. **A draft whose lock was taken writes no checkpoint** (#351; the Python package's entry
     133). `draft` renamed its checkpoint without checking that it still held the lock, so a draft
     frozen past the stale window could land over a job another writer had made meanwhile. It now
     checks, as `clockOut` does, and answers `checkpoint lock lost to another clock-out, checkpoint
     not written: <lock>` (a new sentence) with the briefs it wrote in `written`.
320. **A pack JSON asset or a model output nested past 512 levels throws `ValueError`, as the
    Python package raises it** (#316 G11 A3 / C9; entry 42's refusals, one class).
    `loadToolAsset` threw entry 42's refusal as `SyntaxError` and `extractJson` as an error named
    `PyValueError` (still an `instanceof PyValueError`); both are named `ValueError` now, the
    sentence unchanged. `loadSchema` refuses too, before parsing: `ValueError: schema asset <path>
    is nested too deeply (more than 512 levels), so this refuses to read it`, where it read 513
    and 2,000 levels and threw `RangeError: Maximum call stack size exceeded` at 100,000
    (measured on 14097e6c, Node v26.13.0); `loadTool` throws `tool asset <path> is nested too
    deeply ...` as `ValueError` (it threw `loadToolAsset`'s `SyntaxError`). 512 levels are still
    read.
321. **A JSON text that is not JSON throws an error named `JSONDecodeError`, CPython's class name**
    (#316 G11, J103-DM, review finding F4 (i)). `pyjson.PyJSONDecodeError` (exported) is named
    `JSONDecodeError`, where it was `PyJSONDecodeError`: `extractJson('{"a": }')` and
    `parseJson('[1,')` throw `JSONDecodeError: Expecting value: line 1 column 7 (char 6)` (`... column
    4 (char 3)`), measured on 14097e6c and on this tree, Node v26.13.0. A malformed pack JSON asset
    (`loadToolAsset`, `loadTool`, `loadSchema`: a BOM, broken, trailing data, empty) throws it too,
    where the loaders renamed it `SyntaxError` (entry 93), so the class name is the Python package's
    (`json.JSONDecodeError`) on every path; the sentence is unchanged and the error is still an
    `instanceof PyJSONDecodeError`. `schemaError`'s answer does not change.

Not listed: changes that never reached a release. Some answers broke inside the 1.0.0 branch and
were fixed before any release, for example the hot index's held-head `ino`, three
compiled-build faults and a fourth in the generated shift work (a lambda made in a generator
expression read its variable unbound under mypyc). Also not listed are answers recorded in `docs/porting.md` that this note
did not re-run. The migration note says which ones those are.
