# bantamkit 1.0.0: release notes

What changes for someone who uses 0.40.2, and how to update. Every change: [CHANGELOG](../CHANGELOG.md).

## Updating

**Python**, in the environment that holds bantamkit:

```bash
bantamkit-mcp --update          # or: pip install --upgrade "bantamkit[mcp]"
```

The server and hook entries that 0.40.2 recorded keep working.

**npm**, by how you installed it:

| Installed with | Run |
|---|---|
| `--install`, and `~/.bantamkit/mcp` exists | `npx -y bantamkit-mcp@latest --update` |
| `--install`, and there is no `~/.bantamkit/mcp` | the three commands below |
| `npm install -g` | `npm install -g bantamkit-mcp@latest` |
| `npx -y bantamkit-mcp@latest` in the host entry | nothing |

With the npm of Node 20 and 22, `--install` of 0.40.2 recorded a path inside npx's own cache, which
`--update` does not reach. Record it once more; from 1.0.0 on, `--update` is enough:

```bash
npx -y bantamkit-mcp@latest --install <host> --force      # cursor, copilot, claude-desktop
claude mcp remove bantamkit -s user && npx -y bantamkit-mcp@latest --install claude
npx -y bantamkit-mcp@latest --install-hooks               # if you use the hooks; asks, so use a terminal
```

**From 0.40.1 or earlier, on Python**, also record the server and the hooks again: [the two
commands](install.md#updating---update).

**Then restart or reconnect the host**: a running server keeps the old code. `build_identity` says which
version answers. Your facts, the use ledger and the hook logs stay as they are.

## Breaking: Shiftwork became the workflow tools

<!-- served-tools: dated -->
Both packages serve 22 tools (0.40.2: 16), six of them the new workflow tools.

| 0.40.2 | 1.0.0 |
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
over. Units that were running are `todo` again. `workflow_status {"search": "<words>"}` also finds jobs
that were archived under `.shiftwork/`.

**A job now deletes things**: the temporary folders, builds and merged worktrees that its units
declare, after checking each one ([what is deleted](workflow.md#what-is-deleted-and-when)).

What went from a job, and the guide: [CHANGELOG](../CHANGELOG.md#breaking-shiftwork-became-the-workflow-tools-both-packages),
[Workflow jobs](workflow.md).

## New

- **Python hooks take about a third of the time**: a session start 111 ms instead of 318, an edit
  99 instead of 312, on an Apple silicon Mac. `import bantamkit` takes 19 ms instead of 97: a public
  name is loaded when it is first used.
- **One source for both packages.** Most of the Python package's core is generated from the
  TypeScript the npm package runs, so the two answer alike. Installing needs no Rust.
- **npm has the agent library**: agent, model client, budgets, loop guard, structured answers,
  critique gates, eval suite.
- **npm reads PDF**, `.doc` and `.rtf` (where the computer has `textutil`).
- `pip install bantamkit` also gives the `bantamkit-memory` command.
- Python says at session start when the install is behind PyPI (`BANTAMKIT_UPDATE_CHECK=off`
  turns it off).
- The model client takes limits for an answer's size and a request's time; on npm it follows the
  proxy variables.

New dependencies, installed for you: `crabpot-runtime` 1.0.0 (Python) and `ex-workflow` 1.5.1 (npm). Still
Python 3.11 or later, Node 20 or later. PyPI has one wheel, in pure Python, for every system.

## What changes for you

- **A job file is written only inside its project.** A `.workflow` that is a link to somewhere else is
  read, not written; the answer says what to do.
- **A shared store outside the project** (`extra_stores`) is read only when your own
  `~/.bantamkit/config.yaml` lists it too.
- **Limits** now apply to a fact file, to reading one document and to a model's answer.
- **New files are readable by you only**, and lines end in LF on every system.
- **The skill miner** counts only job units that ended on this machine, and installs by itself only
  from your own sessions.
- **A broken install of a dependency shows later**: the workflow engine is loaded by the first
  workflow call, not when the server starts.

From 0.40.1 or earlier, 0.40.2's changes come too: a project's store writes only inside the project
([links in a store](memory.md#links-in-a-store)), git starts no program that a folder's configuration
names, and Python modules load from the install, not from the folder you are in.

## For people who import the library

- Gone: Python `bantamkit.shiftwork`, `bantamkit.jobbudget` and `bantamkit.experiment`; the npm
  shift work exports, `Py*` helpers and JSON, path, JSON Schema and YAML functions; the script
  `tools/shiftwork/driver.py`.
- `import bantamkit` no longer imports `httpx`, `jsonschema` or `yaml` for you.
- Python moved or dropped many imported names, and assigning a module's name no longer changes what
  it does: see the [migration note](python-1.0.0-migration.md).
- On a few edge-case inputs the answers differ, mostly on the Python side:
  [Changed (Python)](../CHANGELOG.md#changed-python), [Changed (npm)](../CHANGELOG.md#changed-npm).
  Where the two servers differ on purpose:
  [the list](porting.md#where-the-two-runtimes-deliberately-differ).

## Windows is not tested

1.0.0 is built and tested on macOS and Linux. The code that handles Windows is still there, but nobody
has run this release on Windows. If something fails there, open an issue or send a pull request.

## Going back to 0.40.2

- **Python:** `pip install "bantamkit[mcp]==0.40.2"` in the same environment.
- **npm, kept install:** `npm install --prefix ~/.bantamkit/mcp bantamkit-mcp@0.40.2`.
  `--install` never downgrades a kept install, so it will not do this for you.
- **npm, `npx` in the host entry:** name the version, `bantamkit-mcp@0.40.2`.
- Do not run `--update` afterwards: it moves you to the latest release again.

0.40.2 reads everything 1.0.0 wrote to your memory, and the entries stay valid. It does not read
`.workflow/jobs/`: a checkpoint you converted is still where it was, as it was, without the work recorded
in the new job.
