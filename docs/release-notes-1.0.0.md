# bantamkit 1.0.0: release notes (draft, not released)

**Draft.** 1.0.0 is not on npm or PyPI. The last release is 0.40.1, and the install commands there
still give it. This page says what changes for someone who uses 0.40.1.

## One source for both packages

Most of the Python package's core is now generated from the TypeScript the npm package runs, the
workflow engine included, so the two answer alike. A few modules stay hand-written in both.

- Installing needs no Rust. New dependencies, installed for you: `crabpot-runtime==1.0.0` (Python)
  and `ex-workflow` 1.5.1, which closes GHSA-v9f4-fvmm-v555 (npm). Still Python 3.11 or later, Node 20 or later.
- **Compiled Python wheels** for CPython 3.11 to 3.14 on macOS (Apple silicon) and Linux (x86_64,
  aarch64); elsewhere the pure Python wheel, which answers the same
  ([which one am I running?](install.md#compiled-wheels-and-the-pure-fallback)).

## Breaking: Shiftwork became the workflow tools

Both packages serve 22 tools (0.40.1: 16), six of them the new workflow tools.

| 0.40.1 | 1.0.0 |
|---|---|
| `shiftwork_draft` · `shiftwork_plan` | `workflow_draft` · `workflow_plan` |
| `shiftwork_clock_in` · `shiftwork_clock_out` | `workflow_next` · `workflow_complete` |
| `shiftwork_status` | `workflow_status` |
| editing the checkpoint by hand | `workflow_change` |

The five old names are still listed in 1.0.x. They write nothing and answer with the new name.
1.1.0 removes them. Update any instructions of yours that call them.

A job is now one file, `.workflow/jobs/<id>.json`. Add `.workflow/` to `.gitignore`.

**Moving an open checkpoint over**, once per checkpoint:

```
workflow_draft {"from": ".shiftwork/checkpoint.json", "write": true}
```

The old file and its log are only read. Read `notes` in the answer: it says what was not carried
over. Units that were running are `todo` again.

**A job now deletes things**: the temporary folders, builds and merged worktrees that its units
declare, after checking each one ([what is deleted](workflow.md#what-is-deleted-and-when)).

What went from a job, and the guide: [CHANGELOG](../CHANGELOG.md#breaking-shiftwork-became-the-workflow-tools-both-packages),
[Workflow jobs](workflow.md).

## New

- **npm has the agent library**: agent, model client, budgets, loop guard, structured answers,
  critique gates, eval suite.
- **npm reads PDF**, `.doc` and `.rtf` (where the computer has `textutil`).
- `pip install bantamkit` also gives the `bantamkit-memory` command.
- Python says at session start when the install is behind PyPI (`BANTAMKIT_UPDATE_CHECK=off`
  turns it off).
- The model client takes limits for an answer's size and a request's time; on npm it follows the
  proxy variables.

## What changes for you

- **A project's memory store writes only inside the project.** A `.bantamkit/memory` that is a link
  to somewhere else is read, not written; name the real folder with `--store` or
  `BANTAMKIT_MEMORY_DIR` ([links in a store](memory.md#links-in-a-store)).
- **A job file is written only inside its project.** A `.workflow` that is a link to somewhere else is
  read, not written; the answer says what to do.
- **A shared store outside the project** (`extra_stores`) is read only when your own
  `~/.bantamkit/config.yaml` lists it too.
- **git starts no program that a folder's configuration names**, and bantamkit's processes load
  Python modules from the install, not from the folder you are in.
- **Limits** now apply to a fact file, to reading one document and to a model's answer.
- **New files are readable by you only**, and lines end in LF on every system.
- **The skill miner** counts only job units that ended on this machine, and installs by itself only
  from your own sessions.

The full list: [CHANGELOG](../CHANGELOG.md#changed).

## For people who import the library

- Gone: Python `bantamkit.shiftwork`, `bantamkit.jobbudget` and `bantamkit.experiment`; the npm
  shift work exports, `Py*` helpers and JSON, path, JSON Schema and YAML functions; the script
  `tools/shiftwork/driver.py`.
- Python moved or dropped many imported names, and assigning a module's name no longer changes what
  it does: see the [migration note](python-1.0.0-migration.md).
- On a few edge-case inputs the answers differ, mostly on the Python side:
  [Changed (Python)](../CHANGELOG.md#changed-python), [Changed (npm)](../CHANGELOG.md#changed-npm).
  Where the two servers differ on purpose:
  [the list](porting.md#where-the-two-runtimes-deliberately-differ).

## Windows is not tested

1.0.0 is built and tested on macOS and Linux. The code that handles Windows is still there, but nobody
has run this release on Windows. If something fails there, open an issue or send a pull request.

## Upgrading, once 1.0.0 is published

- **npm, kept install:** `npx -y bantamkit-mcp@latest --update`.
- **Python:** `bantamkit-mcp --update` from the environment that holds it, or
  `pip install --upgrade "bantamkit[mcp]"`.
- **npm, `npx` in the host entry:** nothing to run for `@latest` once npx resolves the new release;
  an entry that names a version needs the new one.

**Python, if you use the hooks:** after the update run `bantamkit-mcp --install-hooks` again, and
`bantamkit-mcp --install <host>` for the server entry. bantamkit says so at session start while an
old hook command is there.

Then restart or reconnect the host.

A running server keeps the old code until the host reconnects. `build_identity` says which version
answers. Details: [Install](install.md).

## Going back to 0.40.1

- **Python:** `pip install "bantamkit[mcp]==0.40.1"` in the same environment.
- **npm, kept install:** `npm install --prefix ~/.bantamkit/mcp bantamkit-mcp@0.40.1`.
  `--install` never downgrades a kept install, so it will not do this for you.
- **npm, `npx` in the host entry:** name the version, `bantamkit-mcp@0.40.1`.
- Do not run `--update` afterwards: it moves you to the latest release again.
- 0.40.1 does not read `.workflow/jobs/`. A checkpoint you converted is still where it was, as it
  was; work recorded in the new job is not written back to it.
