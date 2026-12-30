# Workflow jobs

← [README](../README.md) · [MCP server](mcp.md) · [Storage](storage.md) · [Hooks](hooks.md)

A big job is planned once into small units. A fresh agent does each unit from a brief, and the job
lives in one file, so no session has to remember it. The rules (what may start, what a finished run
means, what may be deleted) are [ex-workflow](https://github.com/Ink01101011/ex-workflow)'s `drive`
methodology. bantamkit adds the file, the lock, the machine's facts, the deleting and the six tools.
Both runtimes serve them.

Three roles: the **planner** writes the units, the **driver** calls the tools and starts agents, and
each **agent** gets one brief, does it and reports to the driver.

## The tools

| Tool | Does | Writes |
|---|---|---|
| `workflow_draft` | opens a job from units, or converts a Shiftwork checkpoint | with `write: true`; never overwrites |
| `workflow_plan` | what is ready, held, running, asked | no |
| `workflow_next` | deletes left-over paths, starts units, gives each brief | yes |
| `workflow_complete` | records how a run ended, with follow-ups, lessons and usage | yes |
| `workflow_status` | one job, or all jobs of a repository; searches archived jobs | no |
| `workflow_change` | every other change, one `op` per call | yes |

Every answer has `result`. A refusal is `{"result": "error", "reason": "<what is wrong>; <what to do>"}`
and has written nothing.

## One job from start to end

The calls below ran against the Node server in a new git repository. Line breaks are added, `…` marks
what is cut, and the temporary folder is shown as `/home/dev`.

**Draft.** A dry run shows the limits the job would get. Add `"write": true` to write it.

```
workflow_draft {"job": {"id": "csv-export", "goal": "orders can be exported as CSV",
    "models": {"implementer": ["claude-sonnet-5-6"], "reviewer": ["claude-opus-5-6"]},
    "workspace_root": "/home/dev/work", "branch": "main",
    "agreements": ["run only the tests of what you changed"]},
  "units": [
    {"id": "A", "title": "write the exporter", "touches": ["src/export.js"],
     "verify": "node --test test/export.test.js",
     "workspace": [{"path": "/home/dev/work/A", "kind": "worktree"},
                   {"path": "/home/dev/work/A-tmp", "kind": "temp"}]},
    {"id": "B", "title": "add the download button", "depends_on": ["A"], "touches": ["src/orders.js"]},
    {"id": "R", "title": "review the exporter", "depends_on": ["A"], "reviews": ["A"]}]}

{"result":"draft","state":".workflow/jobs/csv-export.json","units":3,"ready":["A"],"refused":[],"notes":[],
 "config":{"heavy_slots":2,"light_slots":8,"concurrency":10,"min_free_memory_bytes":5153960755,
 "min_idle_cpu_percent":40,"min_free_disk_bytes":30000000000,"over_estimate":2,"feedback":true}}
```

`config` overrides any of these; it cannot change while the job is open. The memory default is 20% of
the machine's, the disk limit is set only with a `workspace_root`, and Windows has no CPU limit.

**Start.** `text` goes to a new agent word for word.

```
workflow_next {"state": ".workflow/jobs/csv-export.json"}

{"result":"started","briefs":[{"unit":"A","role":"implementer","models":["claude-sonnet-5-6"],
 "text":"# Unit A: write the exporter\nRole: Implementer\nRun: 1\nRepository: /home/dev/shop\n\n## What holds\n…"}],
 "held":[{"unit":"B","reason":"dependency","why":"waits for A"},
 {"unit":"R","reason":"dependency","why":"waits for A"}],"questions":[],"removed":[],"kept":[]}
```

`max` (default 1) starts several; `units` names them, all or none.

**Record.** The agent worked in its worktree and committed; the driver passes on the report.

```
workflow_complete {"state": ".workflow/jobs/csv-export.json", "unit": "A", "run": 1, "verdict": "done",
  "handoff": {"notes": "toCsv(rows) is in src/export.js",
    "produced": [{"kind": "commit", "ref": "ce28051"}], "lessons": [], "nothing": []},
  "usage": {"model": "claude-sonnet-5-6", "basis": "actual", "tokens": 41000, "duration_ms": 240000}}

{"result":"recorded","unit":"A","status":"done","next_ready":["B","R"],"created":[],"lessons":[],
 "over_estimate":[],"removed":[{"unit":"A","path":"/home/dev/work/A-tmp","bytes":14}],"kept":[],
 "budget":{"limit":{},"spent":{"tokens":41000,"turns":1,"duration_ms":240000},"remaining":{}},"notes":[]}
```

The temp folder is gone; the worktree stays for the review. The driver merged the branch, then
`workflow_next {"max": 2}` started B and the reviewer R.

`run` is the number in the brief; the agent says it in its report. When a unit was released and
started again, a late report of the first run is refused: `it is of run 1, but run 2 of "A" is going
on`. Pass the number the agent gave. When it gave none, leave `run` out: the number of the run going on
would let the late report pass.

Verdicts: `done`, `needs-review`, `rework` (starts again), `partial` (starts again with these notes),
`blocked`, `escalate` (put the question in `handoff.open_questions`). Without a number from the host,
say `"basis": "unknown"`, never 0 tokens. `handoff.lessons` and `handoff.nothing` (what was of no use)
are answered even when empty (`[]`): a job cannot close before every unit has answered.

B reported a lesson and no usage. R found a fault and made it a follow-up; after R was recorded the
merged worktree of A was removed:

```
workflow_complete {… "unit": "R", "verdict": "done", "handoff": {"notes": "exporter is fine; it does not quote commas",
  "follow_ups": [{"id": "C", "title": "quote commas in the CSV", "depends_on": ["A"], "touches": ["src/export.js"]}],
  "lessons": []}, …}

{"result":"recorded","unit":"R","status":"done","next_ready":["C"],"created":["C"],"lessons":[],
 "over_estimate":[],"removed":[{"unit":"A","path":"/home/dev/work/A","bytes":137}],"kept":[],
 "budget":{"limit":{},"spent":{"tokens":83000,"turns":3,"duration_ms":330015},"remaining":{}},"notes":[]}
```

**Close.** C is not worth doing. The close lists everything still open:

```
workflow_change {"state": ".workflow/jobs/csv-export.json", "op": "drop",
  "args": {"unit": "C", "reason": "no order field holds a comma"}}

{"result":"changed","op":"drop","changed":["C"],"ready":[],"removed":[],"kept":[]}

workflow_change {"state": ".workflow/jobs/csv-export.json", "op": "close"}

{"result":"error","reason":"job \"csv-export\" cannot close: \"B\" has not answered nothing;
 \"R\" has not answered nothing; lesson L1 of \"B\" (name the file the button downloads in
 the unit) is not answered; …"}
```

Answer each, then close:

```
workflow_change {… "op": "lessons", "args": {"adopt": ["L1"]}}
workflow_change {… "op": "feedback", "args": {"unit": "B", "nothing": []}}
workflow_change {… "op": "feedback", "args": {"unit": "R", "nothing": []}}
workflow_change {… "op": "close"}

{"result":"changed","op":"close","changed":[],"ready":[],"removed":[],"kept":[]}
```

A closed job takes no further change, and `workflow_next` answers `done`:

```
workflow_change {… "op": "agree", "args": {"text": "x"}}

{"result":"error","reason":"job \"csv-export\" is closed; nothing was changed; open a new job with workflow_draft for more work"}

workflow_status {}

{"result":"status","jobs":[{"job":"csv-export","state":".workflow/jobs/csv-export.json","units":{"done":3,"dropped":1}}]}
```

## Questions, merges, stops

A second job: unit F1 has a worktree. Its agent ended with `"verdict": "escalate"` and one open
question, which made the question unit `F1-q1`. `workflow_status` lists it; a person answers it,
and the next brief of F1 carries the answer.

```
workflow_change {"state": ".workflow/jobs/date-filter.json", "op": "answer",
  "args": {"question": "F1-q1", "text": "the shop time zone", "by": "Sam"}}

{"result":"changed","op":"answer","changed":["F1-q1"],"ready":["F1"],"removed":[],"kept":[]}
```

F1 then ended `done` before its branch was merged, so its worktree waited:

```
{"result":"recorded","unit":"F1","status":"done",…,"removed":[],
 "kept":[{"unit":"F1","path":"/home/dev/work/F1","reason":"is not merged"}],…}
```

After `git merge`, the next `workflow_next` removed it
(`"removed":[{"unit":"F1","path":"/home/dev/work/F1","bytes":113}]`). `op: stop` halts the whole job
until `op: resume`:

```
workflow_change {… "op": "stop", "args": {"question": "release today?"}}
workflow_next {"state": ".workflow/jobs/date-filter.json"}

{"result":"stopped","briefs":[],"held":[],"questions":[{"id":"p1","text":"release today?"}],"removed":[],"kept":[]}

workflow_change {… "op": "resume", "args": {"text": "yes", "by": "Sam"}}
```

## `workflow_change` ops

| op | `args` |
|---|---|
| `add` · `update` | `{units}` · `{job?, budget?, units?: {id: fields}}` |
| `agree` | `{text?, replaces?, retire?}`: a rule that every later brief carries |
| `drop` | `{unit, reason, waiting}`: `release`, `drop` or `keep`, required when a unit waits for it |
| `release` · `assign` | `{unit, reason}`: the agent is gone · `{unit, agent_id?, model?, note?}` |
| `usage` | `{run, …figures}`: correct a run |
| `check` · `measure` | `{check, passed, mutants?, unit?}` on the current, committed tree; `unit` for one with a worktree · `{row, n, value?, closes?}`, `row` as `R1`, `R2` … of `done_rows` |
| `answer` | `{question, text, by}`: only an answer a person gave |
| `feedback` · `lessons` | `{unit, lessons?, nothing?}` · `{adopt?, dismiss?, nothing?}` |
| `review` | open a review of what merged |
| `block` · `unblock` · `depends` | `{unit, reason}` · `{unit}` · `{unit, on: [ids]}`, `depends` not for a unit that runs or ended |
| `cleanup` | `{unit?, paths?}`: delete now, also what was kept before; what still cannot go is recorded as kept. `paths` names kept paths that a person said may go, where this machine has no record of them |
| `stop` · `resume` | `{question}` · `{text, by}` |
| `close` | `{cancel?, reason?}`: refused while units, checks or lessons are open. A cancel needs a reason and no running unit; it cleans up first, and `kept` names what stays |

## What is deleted, and when

Only paths that a unit declared in `workspace` (absolute), inside the job's `workspace_root`. Temp paths go when
the run ends; a worktree when its unit, and the review of it, are finished. `evidence` always stays, and
once its unit has run `update` can neither drop it nor give it another kind.
It happens in `workflow_next`, after `workflow_complete` and in `op: cleanup`; `workflow_plan` and
`workflow_status` only list.

The job file alone never decides what goes. When a call on this machine declares a path
(`workflow_draft`, `add`, `update`, a follow-up), bantamkit writes it down in
`~/.bantamkit/workflow/`, outside the repository, with what stood there at that moment. Only a path
with such a record is deleted. The record belongs to one job file at one place and one
`workspace_root`, only you can read it, and it goes when the job is closed. So these paths are kept,
and `kept` says why:

- those of a job that came with a repository, or from another machine or an earlier build;
- those of a job whose repository or workspace was moved or copied;
- those of a job whose record is missing or damaged.

Look at them, then delete them yourself, or pass the ones that may go in `paths` of `op: cleanup`.
That is for a path a person agreed to; the call cannot tell who agreed. Such a path still goes through
the checks below, and `paths` works only when the `workspace_root` is one that a new job could have, as
the next paragraph says. There every file in it counts, and a job file proves nothing. Only this machine's
records of the jobs that signed on there do: a path where nothing stood when it was named, unless something
older was moved there. Anything else, also evidence and a worktree that was there before, makes the folder
somebody else's, and you delete the path yourself.

`workspace_root` is the repository, a folder in it such as `<repo>/.claude/worktrees`, or one folder
of its own. A folder of its own is new, empty, or holds only what the units name, worktrees of the
repository, and the workspaces of other jobs (it then has a `.workflow-jobs/`). Refused are the root
of a disk, a home folder, a folder that holds one of these or the repository, and a folder with
anything else in it: take a new folder inside it, such as `<folder>/<job id>`.

Under the job's lock each path is checked, and it stays if:

- it is outside the workspace, another spelling of its real name, a link or a mount;
- it is, or holds, the repository, a `.git`, a state folder, a brief, another unit's path or a
  handed-off file;
- it is, holds or lies in a `.bantamkit` folder, where facts are kept. A worktree may hold one that git
  holds as well;
- this machine has no record of it, or it was there before the job named it (temp and build paths; a
  worktree may be there already);
- nothing shows that it was made for the job. Where nothing stood when the job named the path, what was made
  there after that moment goes, before the unit starts or later: worktrees may be added up front. A path that
  was there already when a unit named it late goes only when it was made after that unit first started, and so
  does every path that 1.0.0 wrote down. What is older stays, such as a folder that was moved there, also by
  the unit itself, and so does a path whose birth time is in whole seconds. Some disks of Linux give no birth
  time (some mounts, tmpfs, NFS): there what was missing when the job named it goes, and a path named late
  stays. On other systems a path without a birth time stays. This is asked again right before the removal. What a
  unit moves into a folder of its own goes with that folder, whatever its age. The computer's clock is
  believed: if it was behind at the naming or the start, what was made in between counts as the job's;
- git ignores it in a worktree that was there before the job named it: it stays until that worktree goes,
  and goes with it. In a worktree that came later, what git ignores goes, whatever its age;
- it is a temp or build path that holds a file git tracks;
- another job uses it. Jobs that share a `workspace_root` see each other through
  `<workspace_root>/.workflow-jobs/`; do not delete that folder while a job is open. A path stays
  while a unit of another job that is not over uses it, something in it or a folder around it;
  evidence of any job always stays. If a job file cannot be read, nothing is deleted and the answer
  names that file;
- a process uses it;
- it holds changes that no commit holds, or a repository with commits that no remote has;
- it is a worktree that is not clean (a changed file marked `assume-unchanged` or `skip-worktree` counts)
  or not merged into `HEAD` or `job.branch`; the branch that the worktree itself has checked out does not
  count. A squash or rebase merge counts when merging again would change nothing on a branch (needs git 2.41);
- a check cannot be made (no `lsof`, no git, no permission).

A path in use, or with unsaved or unmerged work, **waits** and is looked at again, and the job cannot
close meanwhile; `op: cleanup` records it as kept, and only another
`op: cleanup` judges it again. A temp or build path is moved to
`<workspace_root>/.workflow-trash/` first and deleted after the lock is given back. Ignored files in
a clean, merged worktree go with it, but for handed-off ones.

## Changing a tool text

A caller has only the tool texts and the answers. Before a new or changed text is merged, drive a
job with nothing else:

1. Draft five units: one with a worktree and a check, one with a temp path, two that wait for others,
   and a done row.
2. Fail a unit both ways it can fail: `rework` and `blocked`.
3. Let one agent `escalate` with a question, and answer it.
4. Drop a unit that another waits for.
5. Stop the job and resume it, try to close it, then cancel it.

Every time you have to open the source to know the next call, that text is wrong.

## The file and the lock

A job is `<repo>/.workflow/jobs/<id>.json`; add `.workflow/` to `.gitignore`. Both runtimes write the
same bytes. A writer holds `<file>.lock`, waits up to 5 s for another, and replaces the file with a
synced temporary one, so a reader sees the old or the new file, never a part. A dead holder's lock is
taken over at once; one with no name in it, which only a disk without hard links can leave, after 30 s. What is no lock of bantamkit under that name (a folder, a link to a device, a longer file) is
never read to its end; the answer names it, so move it away.

The rights of a job belong to the file named by its id. A copy under another name gets none.

When `.workflow`, `jobs` or the job file is a link that leads out of the repository, `workflow_plan` and
`workflow_status` read the job and every other tool refuses it before it writes. Delete a link you did
not make. To keep jobs elsewhere on purpose, use the folder that holds that `.workflow` as `repo`.

A finished job is archived by [Retention](storage.md#retention) after 7 days.

## Limits

- A holder that hangs but lives keeps the lock: end the process.
- A holder on another host (a shared directory) is judged by the lock's age alone (30 s): one frozen
  past that can overwrite the writer that took over. Containers sharing a directory and a host name
  take each other's locks; give each its own name. On Windows the age alone counts.
- A job file over 4 MB is not read by `workflow_status`, the hook or the miner, and never archived or
  searched. The other tools take it up to 64 MB, so it can still be closed.
- An archive that unpacks to more than 64 MB is neither searched nor mined.
- On Windows idle CPU is not measured, and no check finds the process that uses a path: a path in use
  refuses the rename.
- A closed job takes no clean-up: what a cancel names in `kept` is yours to delete.
- `op: answer` cannot tell a person from an agent. Use it only for an answer a person gave.
- The caller can pass every gate itself: `update` can empty `checks`, `close_checks` and `done_rows`, and
  `check` believes the `passed` it is given. `answer` and `resume` take any name in `by`, `next` starts a
  question unit that is named, and a cancel closes a stopped job. The gates keep an honest driver in
  order; they do not hold one that wants to pass.
- A job's `config` and id are fixed once it is written.

## Coming from Shiftwork

```
workflow_draft {"from": ".shiftwork/checkpoint.json", "write": true}

{"result":"written","state":".workflow/jobs/search-index.json","units":2,"ready":["U2"],"refused":[],
 "notes":["history without an attempt of the unit, kept in ext.bantamkit.migrated: U1",
  "done, but no run says so: U1",
  "finished before the import, so not asked for lessons and brought_nothing: U1"]}
```

1. Convert each open checkpoint once, as above; the old file and its log are only read.
2. Read `notes`: they say what was not carried over. Units that were running are `todo` again.
3. Call the new names: `shiftwork_draft`, `_plan`, `_clock_in`, `_clock_out`, `_status` are now
   `workflow_draft`, `_plan`, `_next`, `_complete`, `_status`.
4. The old names are not served since 1.1.0.
5. What went: [CHANGELOG](../CHANGELOG.md) and the [migration note](python-1.0.0-migration.md#shiftwork-became-the-workflow-tools).
