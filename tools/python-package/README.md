<p align="center"><img src="https://raw.githubusercontent.com/Ink01101011/bantamkit/main/docs/images/bantamkit-logo.png" alt="bantamkit logo: a rooster" width="180"></p>

# bantamkit — memory MCP server for Claude Code, Cursor, VS Code Copilot and Claude Desktop (Python)

[![npm version](https://img.shields.io/npm/v/bantamkit-mcp?logo=npm&label=npm)](https://www.npmjs.com/package/bantamkit-mcp)
[![PyPI version](https://img.shields.io/pypi/v/bantamkit?logo=pypi&logoColor=white&label=PyPI)](https://pypi.org/project/bantamkit/)
[![Python versions](https://img.shields.io/pypi/pyversions/bantamkit?logo=python&logoColor=white)](https://pypi.org/project/bantamkit/)
[![Node version](https://img.shields.io/node/v/bantamkit-mcp?logo=node.js&logoColor=white)](https://www.npmjs.com/package/bantamkit-mcp)
[![License: MIT](https://img.shields.io/github/license/Ink01101011/bantamkit)](https://github.com/Ink01101011/bantamkit/blob/main/LICENSE)
[![npm downloads](https://img.shields.io/npm/dm/bantamkit-mcp?label=npm%20downloads)](https://npm-stat.com/charts.html?package=bantamkit-mcp)
[![PyPI downloads](https://img.shields.io/pypi/dm/bantamkit?label=PyPI%20downloads)](https://pypistats.org/packages/bantamkit)

Coding agents forget everything when the session ends, so you explain the same preferences,
decisions and fixes every time.

**Give your coding agent a memory that outlasts the session.** bantamkit is a Python MCP server:
the agent saves what is worth keeping — a preference you stated, a decision, the fix that worked
— and recalls it next session instead of asking you again. It works with **Claude Code**,
**Claude Desktop**, **Cursor**, **GitHub Copilot in VS Code** and any stdio MCP client. Install it
with `pip install "bantamkit[mcp]"`; after one install it starts **offline**.

**This page is the PyPI package's.** Every command on it runs `bantamkit` from PyPI. The same
server in pure Node is on npm as [`bantamkit-mcp`](https://www.npmjs.com/package/bantamkit-mcp);
it is named where the two differ, but its own install, update and CLI commands live on its page;
run them here and you get nothing.

<p align="center"><img src="https://raw.githubusercontent.com/Ink01101011/bantamkit/main/docs/images/bantamkit-hero.png" alt="Session 1: you say &quot;use pnpm&quot; and the agent calls memory_save. Session 2: the agent calls memory_recall and uses pnpm without asking. In between, the bantamkit MCP server keeps plain Markdown facts in three layers: project (.bantamkit/memory), granted (other stores, read-only) and profile (~/.bantamkit/memory). It works in Claude Code, Claude Desktop, Cursor, VS Code Copilot and any stdio MCP client." width="800"></p>

In the picture: you say "use pnpm" once, the agent stores it with `memory_save`, and in the next
session `memory_recall` brings it back, so the agent uses pnpm without asking.

## 🚀 Quick start

```bash
python -m venv <env>
<env>/bin/pip install "bantamkit[mcp]"
<env>/bin/bantamkit-mcp --install claude     # or claude-desktop, copilot, cursor
```

Then restart the host (in Claude Code, open a new session) and ask the agent to call
`bantamkit_status`. Every route and host is below.

## ✨ What you get

- **Memory that persists:** facts are plain Markdown files you can read and edit.
- **Layered recall:** the project store, the stores you grant, and your own profile store.
- **One command per host:** `--install` sets up Claude Code, Claude Desktop, Cursor or VS Code Copilot.
- **Offline after one install:** no launch needs the network or your shell's PATH.
- **Claude Code hooks, if you want them:** `--install-hooks` recalls facts for you ([docs/hooks.md](https://github.com/Ink01101011/bantamkit/blob/main/docs/hooks.md)).

There is more than memory in it: [the 17 tools](#-what-it-serves), and what is
[under the hood](#-under-the-hood).

## 📑 Contents

| Topic | What you'll find |
|---|---|
| [Install the MCP server](#-install-the-mcp-server) | Try it; the `[mcp]` extra |
| [Install once, run offline](#install-once-run-offline) | A kept venv, or a wheelhouse |
| [Run with pipx at every launch](#run-with-pipx-at-every-launch) | The online form |
| [Connect it to a host](#-connect-it-to-a-host) | The same five steps per host |
| [Connect to Claude Code](#connect-to-claude-code) | `--install claude`, `claude mcp remove` |
| [Connect to Claude Desktop](#connect-to-claude-desktop) | `claude_desktop_config.json` per OS |
| [Connect to Cursor](#connect-to-cursor) | `~/.cursor/mcp.json` |
| [Connect to VS Code (GitHub Copilot)](#connect-to-vs-code-github-copilot) | `mcp.json`, `servers` key |
| [Connect other MCP clients](#connect-other-mcp-clients) | Any stdio host |
| [Configuration](#-configuration) | Every flag and variable, with its default |
| [Update](#-update) | `--update`, pipx, uv, then restart |
| [Troubleshooting](#-troubleshooting) | Timeouts, refusals, the wrong store |
| [What it serves](#-what-it-serves) | 17 tools, three prompts, two resource templates |
| [Requirements](#-requirements) | Python and dependencies |
| [The asset pack](#-the-asset-pack) | `--assets-root`, `BANTAMKIT_ASSETS` |
| [The operator CLI: `bantamkit-memory`](#-the-operator-cli-bantamkit-memory) | status, list, lint, compact, candidates, merge, archived, archive, restore |
| [Where the Python and Node servers differ](#-where-the-python-and-node-servers-differ) | One store; pdf/.doc/.rtf, CLI name, `build_id`, YAML only PyYAML reads |
| [Module API](#-module-api) | `import bantamkit`: the library half |
| [Under the hood](#-under-the-hood) | The store, the hooks, the generated modules, the wheels |
| [Development](#-development) | Clone, test, lint, conformance |
| [Documentation](#-documentation) | The full docs on GitHub |

<a id="-install-the-mcp-server"></a>

## 📥 Install the MCP server

To try it:

```bash
pipx run --spec "bantamkit[mcp]" bantamkit-mcp --assets-root
```

The `[mcp]` extra pulls the MCP SDK. Without it you get the library only, and the server exits
with `bantamkit-mcp needs the MCP extra: pip install "bantamkit[mcp]"`. The uv form,
`uvx --from "bantamkit[mcp]" bantamkit-mcp`, is documented but not measured here.

A host launches the server every session, so for a host use **install once**.

<a id="install-once-run-offline"></a>

### Install once, run offline

**Recommended.**

```bash
python -m venv <env>
<env>/bin/pip install "bantamkit[mcp]"
<env>/bin/bantamkit-mcp --install cursor     # or claude, claude-desktop, copilot
```

`--install` records the venv's console script by absolute path with `"args": []`, so no launch
needs the network or your shell's PATH. Measured on macOS arm64, it served under a GUI app's
PATH, `/usr/bin:/bin:/usr/sbin:/sbin`; the Windows layout (`<env>\Scripts\`) was not.

**No network on the target? Carry a wheelhouse.** Download it on a machine with the **same OS,
CPU architecture and Python minor version** (some wheels, such as `pydantic_core`, are built for
one platform only), copy `wheels/` across, and install from it:

```bash
python -m pip download "bantamkit[mcp]==1.0.0" -d wheels
python -m venv <env>
<env>/bin/pip install --no-index --find-links wheels "bantamkit[mcp]==1.0.0"
<env>/bin/bantamkit-mcp --install cursor
```

For a newer version, repeat both steps with its number. Measurements:
[docs/install.md → Python package: measured detail](https://github.com/Ink01101011/bantamkit/blob/main/docs/install.md#python-package-measured-detail).

<a id="run-with-pipx-at-every-launch"></a>

### Run with pipx at every launch

```json
{"mcpServers": {"bantamkit": {"command": "pipx", "args": ["run", "--spec", "bantamkit[mcp]", "bantamkit-mcp"]}}}
```

No venv to keep, but offline it works **only while pipx's cache lasts**: with the network cut it
exited 1 on a cold pipx home and 0 after one online run
([measured](https://github.com/Ink01101011/bantamkit/blob/main/docs/install.md#pipx-run-launches-online-and-is-offline-only-while-pipxs-cache-lasts)).
For Claude Code: `claude mcp add bantamkit -s user -- pipx run --spec "bantamkit[mcp]" bantamkit-mcp`.

**Windows is not tested.** bantamkit is built and tested on macOS and Linux. The code
handles Windows paths and files, but nobody has run a release from 1.0.0 on there. If something fails, open an
[issue](https://github.com/Ink01101011/bantamkit/issues) or send a pull request.

<a id="-connect-it-to-a-host"></a>

## 🔌 Connect it to a host

`bantamkit-mcp --install <host>` (`claude`, `claude-desktop`, `copilot`, `cursor`) writes an
entry pointing at the console script you ran. It never prompts, so it behaves the same in a
terminal, CI or another agent. For the three JSON hosts it backs the file up as
`<name>.backup-<date>` (a second write the same day takes `<name>.backup-<date>.1`, never
overwriting a backup), keeps its permissions, and refuses a file that does not parse or a
differing entry without `--force`.

Every host has the same steps: **1** command, **2** file, **3** entry, **4** confirm, **5** undo
or re-run. The entry's `command` and `args` depend on the install route:

| Route | `command` | `args` |
|---|---|---|
| Python venv, install once | `/absolute/path/to/env/bin/bantamkit-mcp` | `[]` |
| pipx at every launch | `pipx` | `["run", "--spec", "bantamkit[mcp]", "bantamkit-mcp"]` |

Both rows are PyPI installs. The npm package records a different `command` and `args`, written
on [its page](https://www.npmjs.com/package/bantamkit-mcp); the two shapes are not
interchangeable.

To check a recorded command, run it in a terminal: with nothing on stdin it prints
`usage: bantamkit-mcp …`.

<a id="connect-to-claude-code"></a>

### Connect to Claude Code

1. **Command:** `<env>/bin/bantamkit-mcp --install claude`
2. **File:** none edited directly. It runs `claude mcp add bantamkit -s user -- <command>` (user
   scope, every project), because `~/.claude.json` is the host's file and holds more than MCP
   configuration.
3. **Entry:** printed as `ran    : claude mcp add bantamkit -s user -- <env>/bin/bantamkit-mcp`.
4. **Confirm:** `claude mcp list` lists `bantamkit`; in a session, ask the agent to call
   `bantamkit_status`.
5. **Undo / re-run:** `--force` does not reach Claude Code, and a second add fails with
   `MCP server bantamkit already exists in user config`. Remove first:

   ```bash
   claude mcp remove bantamkit -s user
   <env>/bin/bantamkit-mcp --install claude
   ```

<a id="connect-to-claude-desktop"></a>

### Connect to Claude Desktop

1. **Command:** `<env>/bin/bantamkit-mcp --install claude-desktop`
2. **File:** macOS `~/Library/Application Support/Claude/claude_desktop_config.json` ·
   Windows `%APPDATA%\Claude\claude_desktop_config.json` ·
   Linux `~/.config/Claude/claude_desktop_config.json`
3. **Entry** (key `mcpServers`; each entry takes `command`, `args` and an optional `env`):

   ```json
   {"mcpServers": {"bantamkit": {"command": "/absolute/path/to/env/bin/bantamkit-mcp", "args": []}}}
   ```

4. **Confirm:** it prints `installed bantamkit into claude-desktop` with file, key and command.
   Fully quit and reopen Claude Desktop, then ask it to call `bantamkit_status`.
5. **Undo / re-run:** no uninstall flag; delete the `bantamkit` entry or restore
   `claude_desktop_config.json.backup-<date>`. A matching re-run prints
   `bantamkit is already installed in claude-desktop and matches`; a differing entry needs `--force`.

<a id="connect-to-cursor"></a>

### Connect to Cursor

1. **Command:** `<env>/bin/bantamkit-mcp --install cursor`
2. **File:** `~/.cursor/mcp.json` on every OS (`%USERPROFILE%\.cursor\mcp.json` on Windows);
   `.cursor/mcp.json` for one project, by hand.
3. **Entry** (key `mcpServers`):

   ```json
   {"mcpServers": {"bantamkit": {"command": "/absolute/path/to/env/bin/bantamkit-mcp", "args": []}}}
   ```

4. **Confirm:** it prints `installed bantamkit into cursor` and `key    : mcpServers`. Restart
   Cursor and ask the agent to call `bantamkit_status`.
5. **Undo / re-run:** delete the entry or restore `mcp.json.backup-<date>`. A differing entry,
   such as an old `pipx run` one, is refused and printed beside the proposed one; replace it with
   `<env>/bin/bantamkit-mcp --install cursor --force`.

<a id="connect-to-vs-code-github-copilot"></a>

### Connect to VS Code (GitHub Copilot)

1. **Command:** `<env>/bin/bantamkit-mcp --install copilot`
2. **File:** macOS `~/Library/Application Support/Code/User/mcp.json` ·
   Windows `%APPDATA%\Code\User\mcp.json` · Linux `~/.config/Code/User/mcp.json`;
   `.vscode/mcp.json` for one workspace, or **MCP: Open User Configuration**, by hand.
3. **Entry:** the key is **`servers`**, not `mcpServers`, plus `"type": "stdio"` — the detail
   that catches people out:

   ```json
   {"servers": {"bantamkit": {"type": "stdio", "command": "/absolute/path/to/env/bin/bantamkit-mcp", "args": []}}}
   ```

4. **Confirm:** it prints `installed bantamkit into copilot` and `key    : servers`. Restart
   VS Code and ask Copilot to call `bantamkit_status`.
5. **Undo / re-run:** delete the entry or restore `mcp.json.backup-<date>`; `--force` replaces
   a differing entry.

<a id="connect-other-mcp-clients"></a>

### Connect other MCP clients

Any stdio MCP host runs the same `command`/`args` and talks JSON-RPC on stdin and stdout; nothing
here is host-specific. Codex and a generic JSON config:
[docs/mcp.md → Client setup](https://github.com/Ink01101011/bantamkit/blob/main/docs/mcp.md#client-setup).

<a id="-configuration"></a>

## 🔧 Configuration

Flags go in the entry's `args`; environment variables in its `env` block (or
`claude mcp add -e NAME=value`). Both runtimes print the same `--help`.

| Setting | What it does | Default | Example |
|---|---|---|---|
| `BANTAMKIT_MEMORY_DIR` | Pins the store to one absolute path; a relative or unreachable path refuses at startup | unset: nearest existing `.bantamkit/memory` at or above the start directory | `"env": {"BANTAMKIT_MEMORY_DIR": "/abs/project/.bantamkit/memory"}` |
| `--store STORE` | One store, layering off; outranks `BANTAMKIT_MEMORY_DIR` | off (layered) | `"--store", "/abs/store"` |
| `--start START` | Where project-store discovery starts; not with `--store` | cwd | `"--start", "/abs/project"` |
| Layered memory | Recall reads the project store, stores granted in `.bantamkit/config.yaml`, and `~/.bantamkit/memory`; saves go to the project store | on | [docs/memory.md → Layers](https://github.com/Ink01101011/bantamkit/blob/main/docs/memory.md#layers) |
| `--k K` | Default recall budget | `3` | `"--k", "5"` |
| `--index-budget BYTES` | Memory index byte budget | `24000` | `"--index-budget", "32000"` |
| `BANTAMKIT_EVENT_LOG` | Logs tool outcomes as JSONL | off; `on` → `<store>/events/mcp.jsonl`; other values are a path | `"env": {"BANTAMKIT_EVENT_LOG": "on"}` |
| `BANTAMKIT_SKILL_AUTO` | Skills from experience (#206): lets the daily run install a skill it mined from your own sessions, make low-risk edits to installed skills and promote a much-used one to a native link on its own. Off, the same work waits for you as proposals in the `skill_propose` prompt | **off**; `on` (or `1`/`true`/`yes`) opts in | `"env": {"BANTAMKIT_SKILL_AUTO": "on"}` |
| `BANTAMKIT_SKILL_TRIGGERS` | Skills from experience (#301): lets recall append one `[skill]` line when a trigger phrase mined from your own past prompts appears in the prompt; the top hits are unchanged | **off**; `on` (or `1`/`true`/`yes`) turns it on | `"env": {"BANTAMKIT_SKILL_TRIGGERS": "on"}` |
| `BANTAMKIT_ASSETS` | Your own asset pack (skills, rubrics, schemas) | the pack inside the package | `"env": {"BANTAMKIT_ASSETS": "/abs/my-assets"}` |
| `BANTAMKIT_HOST_LOG_ROOT` | Where `--mcp-report` finds the host's MCP logs | macOS `~/Library/Caches/claude-cli-nodejs`; elsewhere unset | `BANTAMKIT_HOST_LOG_ROOT=/abs/logs bantamkit-mcp --mcp-report` |
| `BANTAMKIT_PRICES` | Price table for the token ledger | `pricing/default.json` in the asset pack | `"env": {"BANTAMKIT_PRICES": "/abs/prices.json"}` |

Don't add `--store` by reflex: the default is layered, and the layering is most of the value.
One-shot commands that print and exit: `--install {claude,claude-desktop,copilot,cursor}` (with
`--force`), `--install-hooks` / `--remove-hooks` (with `--yes`), `--hook`, `--update`,
`--assets-root`, `--mcp-report`, `--statusline`, `-h`. More:
[store binding](https://github.com/Ink01101011/bantamkit/blob/main/docs/mcp.md#which-memory-store-the-server-binds) ·
[pinning](https://github.com/Ink01101011/bantamkit/blob/main/docs/memory.md#pinning-the-store-bantamkit_memory_dir) ·
[event log](https://github.com/Ink01101011/bantamkit/blob/main/docs/eventlog.md#the-switch) ·
[prices](https://github.com/Ink01101011/bantamkit/blob/main/docs/ledger.md).

<a id="-update"></a>

## 🔄 Update

```bash
<env>/bin/bantamkit-mcp --update       # a pip install from PyPI: runs pip install --upgrade bantamkit==<latest>
pip install -U "bantamkit[mcp]"        # the same, by hand
pipx upgrade bantamkit                 # pipx
uv tool upgrade bantamkit              # uv
```

`--update` (`check the package index and update this install if it differs, then exit`) asks
this interpreter's pip which version the index has (`pip install --dry-run --report -`, so pip's
own index, proxy and credentials apply), installs exactly that version, and says `updated … to
<latest>` only after the installed distribution reports it; it is the only network access here. An editable
install, a local file or a source tree is refused with exit 1 and a sentence naming the manual
route (for a clone, `git pull`). For a wheelhouse, repeat the download and install.

**Then restart the server in the host** (`/mcp` → reconnect in Claude Code; fully restart Claude
Desktop). `bantamkit_status` prints the version **and the `build_id` of the code answering
you**; a new version with an old `build_id` means an old process.

<a id="-troubleshooting"></a>

## 🩺 Troubleshooting

| Symptom | Fix |
|---|---|
| The host times out; the server never answers | A `pipx run` entry with a cold cache and no network. Use [Install once, run offline](#install-once-run-offline) |
| `ENOENT` from the host | A GUI host does not read your shell rc, so `pipx` is not on its PATH. `--install` records an absolute path |
| `bantamkit-mcp needs the MCP extra: pip install "bantamkit[mcp]"` | Install with the `[mcp]` extra |
| `already has a bantamkit entry with different settings … re-run with --force to replace it` | Re-run with `--force`; the old file is kept as `.backup-<date>` (`.backup-<date>.1` and on for a later write the same day) |
| `… is not valid JSON, so this refuses to touch it` | Fix the host's file by hand, then re-run |
| `MCP server bantamkit already exists in user config` | `claude mcp remove bantamkit -s user`, then install again |
| `pinned memory store must be an absolute path` or `pinned memory store is unreachable` | Give `BANTAMKIT_MEMORY_DIR` an absolute path that exists |
| Recall finds nothing, or the wrong store | Set `BANTAMKIT_MEMORY_DIR`; the reply names the store it searched ([the three states](https://github.com/Ink01101011/bantamkit/blob/main/docs/mcp.md#the-three-states-and-what-memory_recall-tells-the-model)) |
| `AssetNotFound: no assets directory found; set BANTAMKIT_ASSETS` | See [The asset pack](#-the-asset-pack) |

<a id="-what-it-serves"></a>

## 🧰 What it serves

It serves 17 tools, three prompts (`bantamkit_status`, `skill_audit` and `skill_propose`) and two resource templates
(`bantamkit://skills/{name}`, `bantamkit://rubrics/{name}`):

| Tool | What it does |
|---|---|
| `memory_save` | store one durable fact, deduped and budgeted |
| `memory_recall` | retrieve facts matching a query |
| `memory_compact` | archive the stalest facts to fit the index budget |
| `memory_dream` | consolidate facts the project and profile layers hold under the same name |
| `memory_queries` | list the facts that have no likely-prompt queries yet, and store the queries written for them; recall matches a prompt against them |
| `validate_json` | validate a document against a JSON Schema |
| `skill_audit` | audit a skill catalogue for findings |
| `work_plan` | turn any `{id, depends_on, priority}` graph into the batches that may run in parallel, plus the widest fan-out |
| `workflow_draft` | open a job from units, or convert a Shiftwork checkpoint; a dry run unless `write: true` |
| `workflow_plan` | read-only: what is ready, held, running or asked |
| `workflow_next` | delete left-over paths, start units and give each its brief |
| `workflow_complete` | record how a run ended, with follow-ups, lessons and usage |
| `workflow_status` | read-only: one job, or all jobs of a repository; searches archived jobs |
| `workflow_change` | every other change to a job, one `op` per call |
| `token_ledger` | what a session cost, read off the host's transcripts |
| `bantamkit_status` | is bantamkit working, and which build: version, `build_id`, store health against its budget |
| `build_identity` | report the fingerprint of the source on disk, not the executing code — useful when a machine carries two installs under one name |

The six `workflow_*` tools run a job of many agents from one file; [docs/workflow.md](https://github.com/Ink01101011/bantamkit/blob/main/docs/workflow.md) is the guide.
The `shiftwork_*` names they replace are not served since 1.1.0: call the `workflow_*` tools.

The document reader `bantamkit_read` is no longer served; it stays in the library as
`bantamkit.docread`.

<a id="-requirements"></a>

## 📋 Requirements

Python 3.11 or newer. Four runtime dependencies — `httpx`, `jsonschema`, `pyyaml` and
`crabpot-runtime` (what the generated modules run on) — plus `mcp` under the `[mcp]` extra. The
search library [Octopick](https://github.com/Ink01101011/octopick) is not a dependency: its code is
compiled into the package, with its licence in `THIRD_PARTY_NOTICES.txt`.

<a id="-the-asset-pack"></a>

## 📦 The asset pack

Contracts, schemas, eval tasks, rubrics and tool manifests ship inside the package.
`bantamkit-mcp --assets-root` prints the resolved directory and its file count, and
`BANTAMKIT_ASSETS` overrides it. A build that cannot find the pack fails instead of shipping
without it.

<a id="-the-operator-cli-bantamkit-memory"></a>

## 🧹 The operator CLI: `bantamkit-memory`

Store maintenance, not served over MCP. The package installs a second console script beside
`bantamkit-mcp`:

```bash
bantamkit-memory status     # index size, budget, headroom, archive count
bantamkit-memory lint       # exit 1 if the store is malformed or over budget
bantamkit-memory compact    # archive the stalest facts
bantamkit-memory archived   # list what compaction has moved out
bantamkit-memory archive <name>
bantamkit-memory restore <name>
bantamkit-memory list       # one line per live fact; filter with --type, --outcome, --status
bantamkit-memory candidates # facts that look finished; --apply archives them
bantamkit-memory merge --names <a> <b> --name <new> --type <type> --description <text> --body <text>
```

`python -m bantamkit.memory …` runs the same CLI when the script is not on `PATH`.

`archive` moves a fact out without deleting it; `restore` brings it back by name. `merge` turns the
named facts into one new fact and archives the originals; it is a dry run unless you add `--apply`.
Full reference: [docs/memory.md → The operator CLI](https://github.com/Ink01101011/bantamkit/blob/main/docs/memory.md#the-operator-cli).

<a id="-where-the-python-and-node-servers-differ"></a>

## 🔀 Where the Python and Node servers differ

Both servers read and write the same on-disk store. Every feature lands in both in one change, and
a conformance case compares their answers. Three differences are deliberate, each ruled in the
[divergence table](https://github.com/Ink01101011/bantamkit/blob/main/docs/porting.md#where-the-two-runtimes-deliberately-differ):

- **pdf, `.doc` and `.rtf`:** this side's reader (`bantamkit.docread`) reads them, pdf with a
  stdlib reader and `.doc`/`.rtf` through macOS `/usr/bin/textutil`; the Node side refuses them
  by name.
- **`build_id`** hashes the executing tree, so it differs by construction; `assets_digest` is
  identical, and that is the one that carries meaning.
- **Hand-edited YAML that only this side reads.** A fact file's frontmatter is read by PyYAML
  here. Eight shapes it accepts — an anchor, `!!str`, a flow mapping (empty or not), a nested
  flow sequence, a flow-sequence pair, a flow sequence over two lines, an anchored sequence
  item — are refused by name on the Node side, whose recall and save skip that file and say
  so. Every fact the tools *write* is in a shape both sides read.

<a id="-module-api"></a>

## 🧩 Module API

The package is a server first, but it is importable too: `import bantamkit` is a supported call,
and the names behind it are part of what is published.

The table below is what `import bantamkit` gives you. A name that only exists in a submodule is not
API.

**There is no `exports` map in Python, so nothing is sealed.** Every module in the wheel is
deep-importable — `from bantamkit.mcpserver import main` resolves, and so does
`from bantamkit.memory import MemoryStore`. That is the opposite of the npm package, which
declares a single `.` entry point and refuses every deep import with
`ERR_PACKAGE_PATH_NOT_EXPORTED`. Only the names below are *intended* as API; the rest are
reachable because Python has no way to say otherwise.

Submodules are also bound as a side effect of the package's own imports; they are not part of the
list. There is no `__all__`, so `from bantamkit import *` takes them too.

| Module behind it | What it is | Names |
| --- | --- | --- |
| `bantamkit.agent` | the tool-calling loop | `Agent`, `AgentResult`, `MaxTurnsExceeded`, `ToolDef` |
| `bantamkit.client` | the OpenAI-compatible transport and its wire types | `APIError`, `BantamError`, `Message`, `ModelClient`, `OpenAICompatible`, `Response`, `Tool`, `ToolCall`, `TransportError`, `Usage` |
| `bantamkit.critique` | the critique gate and its rubrics | `CritiqueExhausted`, `CritiqueGate`, `GroundedCritiqueGate`, `Rubric`, `load_rubric` |
| `bantamkit.evalrun` | the suite runner | `CONFIGS`, `format_report`, `run_suite` |
| `bantamkit.structured` | schema-constrained output | `StructuredOutputError`, `structured` |
| `bantamkit.contract` | JSON out of model prose, and evidence rendering | `extract_json`, `render_evidence` |
| `bantamkit.loopguard` | the repetition cut-off | `LoopGuard` |
| `bantamkit.filegraph` | the file-access graph | `FileAccessGraph` |
| `bantamkit.memory` | the memory store | `Memory`, `MemoryStore` |

**This is not the npm package's export surface.** Both runtimes serve the same 17 MCP tools, but
what each one exports *to an importer* differs: npm also exports the memory store's file
functions, the asset pack and the event log. A name spelled the same on both sides is no promise
about behaviour, and a parity claim about the MCP tools is not a parity claim about these.

**A worked start.** Copy-paste examples:
[`examples/`](https://github.com/Ink01101011/bantamkit/tree/main/examples).

```python
from bantamkit import Agent, CritiqueGate, Memory, OpenAICompatible, Tool, ToolDef

client = OpenAICompatible(base_url="http://localhost:11434/v1", model="qwen2.5:7b-instruct")

price_lookup = ToolDef(
    tool=Tool(
        name="price_lookup",
        description="Get the unit price of an item",
        parameters={
            "type": "object",
            "required": ["item"],
            "properties": {"item": {"type": "string"}},
        },
    ),
    handler=lambda item: f"{item} price: 25",
)

agent = Agent(client=client, tools=[price_lookup]).use(
    Memory(store="./.bantam-memory"),
    CritiqueGate("task-completion"),
)

result = agent.run("What does a widget cost? Remember it for next time.")
print(result.output, result.usage.total)
```

Which options are worth attaching, measured over 528 runs per model:
[docs/usage.md → Recommended defaults](https://github.com/Ink01101011/bantamkit/blob/main/docs/usage.md#recommended-defaults).

<a id="-under-the-hood"></a>

## 🧱 Under the hood

- **The store.** Facts live under `.bantamkit/memory`, deduped and held to a byte budget.
  `memory_save` and `memory_recall` do the work; `memory_compact` and `memory_dream` keep the store
  tidy.
- **The layers.** Recall reads the project store, any stores you grant in `.bantamkit/config.yaml`,
  and your profile store `~/.bantamkit/memory`. Saves go to the project store.
- **The installer.** `--install` backs up any file it edits and never prompts.
- **The hooks.** `--install-hooks` puts the memory index in front of each new session, surfaces
  matching facts on each prompt, mirrors each fact Claude Code writes into its own auto-memory into
  the project store (one way, new writes only), and nudges a save at the end of a long session that
  saved nothing ([docs/hooks.md](https://github.com/Ink01101011/bantamkit/blob/main/docs/hooks.md)).
- **More than memory.** JSON Schema validation, a token ledger read off the host's transcripts, a
  skill-catalogue audit, and workflow tools that plan and hand off multi-step jobs. The rules of a
  job come from [ex-workflow](https://github.com/Ink01101011/ex-workflow)
  ([docs/workflow.md](https://github.com/Ink01101011/bantamkit/blob/main/docs/workflow.md)).
- **Offline.** `--install` records the venv's console script by absolute path.
- **Same answers as the Node server.** The two share a memory store on disk, and every surface is
  compared between both runtimes by a conformance suite (`node tools/conformance/run.mjs --all` in
  the repository), so install whichever your host makes easy.
- **One source.** Much of this package's core (the memory store, recall, the storage layer, the
  fact-file codec, the event log, the token ledger, the work planner, the workflow jobs) is compiled
  from the Node server's TypeScript by [crabpot](https://github.com/Ink01101011/crabpot), a Rust
  compiler in its own repository, and shipped as Python under `bantamkit/_generated/`. It runs on
  the `crabpot-runtime` package. `pip install` needs no Rust and no C compiler, and the public
  Python API is unchanged.
- **One wheel.** PyPI carries one pure-Python wheel (`py3-none-any`) for every system and for
  CPython 3.11 and later. `build_identity`'s `compiled` field says `none` for it
  ([the wheel](https://github.com/Ink01101011/bantamkit/blob/main/docs/install.md#the-wheel-and-the-compiled-build)).
- **A Python library for small models, too.** `import bantamkit` lifts small-model agents
  (~1B–8B, any OpenAI-compatible endpoint) — see [Module API](#-module-api).

<a id="-development"></a>

## 🧪 Development

```bash
git clone https://github.com/Ink01101011/bantamkit
cd bantamkit
python3 tools/crabpot/build-python.py    # writes runtime-py/, which Git does not hold
python -m venv .venv && .venv/bin/pip install -e "runtime-py[dev,mcp]"
.venv/bin/python -m pytest runtime-py/tests -q
.venv/bin/ruff check runtime-py tools
```

The build needs a Rust compiler and the pinned package sources, once: see
[Porting → For a contributor](https://github.com/Ink01101011/bantamkit/blob/main/docs/porting.md#for-a-contributor-start-here).
Edit `runtime-ts/src`, `tools/python-package` or `tests/python`, never `runtime-py/`, and build again.

The cross-runtime gate needs Node:

```bash
node tools/conformance/run.mjs --all
```

<a id="-documentation"></a>

## 📚 Documentation

| Page | Covers |
|---|---|
| [Source on GitHub](https://github.com/Ink01101011/bantamkit) | The repository and its README |
| [npm package `bantamkit-mcp`](https://www.npmjs.com/package/bantamkit-mcp) | The pure-Node server |
| [Install](https://github.com/Ink01101011/bantamkit/blob/main/docs/install.md) | Requirements, editable install, measured MCP install detail |
| [MCP](https://github.com/Ink01101011/bantamkit/blob/main/docs/mcp.md) | Client setup and which memory store the server binds |
| [Memory](https://github.com/Ink01101011/bantamkit/blob/main/docs/memory.md) | Store layout, layers, pinning, the operator CLI |
| [Porting](https://github.com/Ink01101011/bantamkit/blob/main/docs/porting.md) | What the two runtimes disagree about |

MIT.
