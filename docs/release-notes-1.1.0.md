# bantamkit 1.1.0: release notes

What changes for someone who uses 1.0.0, and how to update. Every change: [CHANGELOG](../CHANGELOG.md).

## In short

- **Recall and save are faster on a large memory store.** The answers are the same.
- **The hooks no longer lose records** when many of them run at the same time.
- **Safer with files that you did not write**, and with processes that are killed or stand still.
- **The five `shiftwork_*` tools are gone.** Use the `workflow_*` tools.
- **Your facts do not change.** The files of the store stay as they are.

## Updating

```bash
bantamkit-mcp --update                                   # Python
npx -y bantamkit-mcp@latest --update                     # npm, kept install at ~/.bantamkit/mcp
npm install -g bantamkit-mcp@latest                      # npm, global install
```

With `npx -y bantamkit-mcp@latest` in the host entry there is nothing to run. Then restart or
reconnect the host: a running server keeps the old code. `build_identity` says which version answers.

Restart your own Python programs too when they import bantamkit: one that was running during the update
can fail with an `ImportError` when it reads its first document. The message may ask you to install
`crabpot-runtime`; a restart is enough.

## Removed: the `shiftwork_*` tools

In 1.0.x they were still listed, wrote nothing and answered with the new name. 1.1.0 does not serve
them: a call gets the unknown-tool answer. Both packages now serve 17 tools. Change any instructions
of yours that still use an old name.

| Removed | Use |
|---|---|
| `shiftwork_draft` | `workflow_draft` |
| `shiftwork_plan` | `workflow_plan` |
| `shiftwork_clock_in` | `workflow_next` |
| `shiftwork_clock_out` | `workflow_complete` |
| `shiftwork_status` | `workflow_status` |

An old checkpoint can still be converted: `workflow_draft {"from": "<file>", "write": true}`.

## Faster

- **Recall** looks only at the facts that can match your words, not at every fact.
- **Save** writes only the parts of the search index that changed.

| Median, in ms | Facts | Node 1.0.0 | Node 1.1.0 | Python 1.0.0 | Python 1.1.0 |
|---|---|---|---|---|---|
| Save a new fact | 97 | 13.6 | 5.6 | 24.7 | 9.9 |
| | 1,000 | 109 | 36 | 220 | 69 |
| | 10,000 | 1,228 | 411 | 4,032 | 1,317 |
| Recall | 97 | 1.14 | 0.85 | 3.9 | 3.0 |
| | 1,000 | 2.4 | 1.6 | 11.2 | 9.8 |
| Recall by a rare word | 1,000 | 1.36 | 0.41 | 7.7 | 1.4 |
| Prompt hook, whole process | 97 | 71 | 63 | 126 | 100 |
| | 1,000 | 83 | 71 | 161 | 120 |

Measured on one Mac (Node 24, Python 3.12). What got slower:

- The first recall after the update, once, while it builds the new index: 0.1 s with 1,000 facts and 0.7 s with
  10,000 on Node, 0.3 s and 2.7 s in Python.
- A word that no fact holds, by up to 0.9 ms over 10,000 facts.
- A Node program that starts for one recall and ends: about 4 ms on 42. The same in Python takes 13 ms less.

The larger the store, the more this matters. Replies, their order and their scores are the same as
before.

## Hooks keep their records

Several hook processes can run at once, for example when an agent reads many files in one step. In
1.0.0 one of them could overwrite what another had written. Now a hook that cannot get its turn
writes its change to a file of its own, and the next hook adds it. A few rare cases remain:
[what stays possible](hooks.md#how-the-session-ledger-is-written).

## Safer

Before this release every part was attacked on purpose: updates, documents, workflow jobs, the memory
store, search, hooks, the MCP server, and processes killed or paused in the middle of a write. What a
user may notice:

- **A paused process no longer undoes a save of another one**, for example after the computer slept.
- **Deleting is stricter.** The workflow tools delete a path only if it was made after the job named
  it, or after its unit first started. Anything older stays, and `kept` says so. A job that was begun with 1.0.0
  can therefore leave folders that you delete yourself.
- **The Python server no longer opens an address or a file that a JSON schema names.**
- **`--update` in Python installs wheels only**, so no code of a package runs to answer it.
- **`--install-hooks` and `--remove-hooks` leave your own hooks alone** when they only look like ours.
- **Answers say what is on the disk.** A save that wrote the fact but not `index.md` says so.
- **Very large input has limits**, and an answer that names them: a fact or a skill of more than 4 MB is
  skipped, a `config.yaml` of more than 1 MB is refused, and so is a schema check of more than 1.6 million steps.

The whole list is under *Security* in the [CHANGELOG](../CHANGELOG.md).

**Do not leave 1.0.0 and 1.1.0 running on the same store for long.** They read each other's facts, but a
1.0.0 that stood still can still undo a save. Update every place that starts bantamkit, then restart the hosts.

## New index files

The search index has a new format, with new file names in `~/.bantamkit/index/` (or in
`BANTAMKIT_INDEX_DIR`). The first recall after the update builds it once, so that one call is slower.

1.1.0 does not read, change or delete the index files of 1.0.0. They stay beside the new ones, and
a 1.0.0 that still runs on the same computer keeps using them.

The new files are smaller, so the `index facts` line of `bantamkit_status` shows fewer bytes than in
1.0.0 for the same facts. Nothing is missing.

**To delete the old files by hand**, when nothing runs 1.0.0 any more:

```bash
find ~/.bantamkit/index -maxdepth 1 \( -name '????????????????.json' \
  -o -name '????????????????.postings-??.json' -o -name '????????????????.words-??.json' \) -delete
```

This leaves the new files (`.v6.`) and the `.qterms.json` files. An index is built from your facts,
so deleting one loses nothing.

## One new dependency

The npm package now installs [Octopick](https://github.com/Ink01101011/octopick) 1.0.0, a small search
library with no dependencies of its own. The Python package has no new dependency: the same code is
built into it. It needs `crabpot-runtime` 1.1.0 instead of 1.0.0, which makes the Python hooks start
faster.

The npm package also takes `ex-workflow` 1.5.3 instead of 1.5.1; the Python package has the same code built
in. It fixes how approvals and blockers work together, and closes ways to finish an item without evidence.
The `workflow_*` tools did not have these faults: their answers and your job files stay the same.

## For people who import the Python modules

`bantamkit.storage.hotindex` changed with the new index format: see [CHANGELOG](../CHANGELOG.md).
`runtime-py/` is no longer kept in Git, so installing straight from Git
(`#subdirectory=runtime-py`) works up to `v1.0.0` only. Installing from PyPI is the same as before.

## What does not change

- Your facts and their files, the store layout, the layers and the use history.
- The other tools and their answers, but for the cases under [Safer](#safer).
- Python 3.11 or later, Node 20 or later.
- Windows is still not tested. If something fails there, open an issue or send a pull request.

## Going back to 1.0.0

- **Python:** `pip install "bantamkit[mcp]==1.0.0"` in the same environment.
- **npm, kept install:** `npm install --prefix ~/.bantamkit/mcp bantamkit-mcp@1.0.0`.
- **npm, global install:** `npm install -g bantamkit-mcp@1.0.0`.
- **npm, `npx` in the host entry:** name the version, `bantamkit-mcp@1.0.0`.
- Do not run `--update` afterwards: it moves you to the latest release again.

1.0.0 reads all your facts. It uses its own index files; if you deleted them, it builds them again.
In a hook session that is still open while you switch, one file may be read a second time
([details](hooks.md#how-the-session-ledger-is-written)).
