# Speed harness

Times rows of the product over two or more source trees ("arms"), on a generated store. Node and Python give the same
JSON lines. Every run needs its own `HOME` (the runners set one per bed) and a work directory you name.

```sh
node base.mjs --out W/base                        # the frozen 1.0.0 tree (e7e4f8cb), built
node run.mjs --work W/beds --arm base=W/base --arm cand=W/cand --profile real,k1 --out W/rows.jsonl
python run.py --work W/beds --arm base=W/base --arm cand=W/cand --profile real,k1 --out W/rows.jsonl
node test.mjs --work W/test --base W/base --python PATH   # an arm slowed by 5 ms must show as slower
```

A published number comes from a run with nothing else on the machine (`HEAVY_ALONE=1`).

## Add an arm

`node base.mjs --out W/cand --commit <sha>` (add `--no-build`, patch the sources, then `node base.mjs --build W/cand`),
and pass `--arm cand=W/cand`. Python reads `runtime-py/src` of the tree. A tree of a commit after 1.0.0 has no
`runtime-py/` until `python3 tools/crabpot/build-python.py` has run in it (`base.mjs` builds Node only); run that
again after a TypeScript patch.

## Add a row

`rows/<topic>.mjs` exports an array, `rows/<topic>.py` a list `ROWS`; run it with `--rows <topic>` (or a path).
An entry is `{name, issue, profiles?, setup}`. `setup(ctx)` returns `{run(i), before?(i), after?(i, result)}`; only
`run` is timed. `after` checks the result and puts the bed back, so every call sees the same store.

`ctx`: `bed` (see `profiles.mjs`: `home`, `project`, `store`, `indexBudget`, `names`, `files`, `queries`, `session`,
`transcript`, `repoId`, `usageLog`, `touchLog`, `ledger`), `tree`, `spawn`, and in Node `load('memory/store.js')`.
Python rows import `bantamkit` as usual, inside `setup`.

Whole process: make `run` call `ctx.spawn([script, ...args], {input, env})` (Node, `script` under `runtime-ts/dist`) or
`ctx.spawn(["-m", module, ...], input, env)` (Python). The time then includes the spawn.

## Output

One line per row and arm: `row, issue, lang, profile, arm, n, p50, p95` (ms) and `counters`. `base-aa` is `base`
again: a difference no larger than its difference from `base` is noise. The table on stderr compares p50.

`counters` come from one extra call (call number 0) after the timed ones, with the file system wrapped: `factReads`
(files of `facts/` and `archive/` opened to read), `reads` (all files opened to read), `bytesRead`, `filesWritten`
(files opened to write or append, temporary and lock files included). `stat` and directory listings are not counted.
A whole Node process also counts what its module loader reads and Python's does not: compare arms of one language only.

## Profiles

| name | live | archived | ledger | touch rows | usage rows | index budget |
|---|---:|---:|---:|---:|---:|---:|
| real | 97 | 80 | 55 | 4,300 | 525 | 24,000 |
| full | 180 | 12 | 55 | 4,300 | 525 | 24,000 |
| k1 | 1,000 | 50 | 55 | 4,300 | 525 | 1,000,000 |
| k10 | 10,000 | 200 | 55 | 4,300 | 525 | 10,000,000 |

`real` has the counts of the largest store in daily use; `full` has short lines and an index near its budget.
Fact file sizes follow those of a store in daily use (median about 1.3 kB, 95th percentile 2.3 kB). In `full` the
descriptions are kept short, about 68 bytes, so that 180 index lines fit 24,000 bytes; `k1` and `k10` use 150.
