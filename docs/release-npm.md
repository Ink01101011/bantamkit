# Releasing `bantamkit-mcp` to npm

Publishing is **outward-facing and irreversible in practice** — npm unpublish is restricted
after 72 hours, and a name, once taken, is taken. Nothing in this document should be run
without an explicit decision to publish.

For the PyPI/tag side of a release see [install.md](install.md#releasing-maintainers). For
what the package *is*, see [`runtime-ts/README.md`](../runtime-ts/README.md).

## What ships

```
name      bantamkit-mcp
version   1.1.0           (runtime-ts/package.json)
type      module            (ESM)
license   MIT               LICENSE vendored from the repository root at prepack
engines   node >= 20        raised from 18 by 856bc128: 18 is a floor the conformance suite cannot keep
bin       bantamkit-mcp     -> dist/cli.js        the MCP server, what a host launches
          bantamkit-memory  -> dist/memory/cli.js the memory lifecycle CLI
files     dist, assets      plus README.md, LICENSE and package.json, which npm packs
                            unconditionally
deps      @modelcontextprotocol/sdk  pinned exactly 1.32.2
          ex-workflow                pinned exactly 1.5.3
          octopick                   pinned exactly 1.0.0
```

Three runtime dependencies, each pinned exactly. `devDependencies` do not ship.

`files` is an allow-list: `src/`, `test/`, `tsconfig.json` and everything under `tools/` stay
out of the tarball. That is what makes "no Python at runtime" true — the conformance harness
shells out to CPython, and it is not in the package.

## The order of a release

1. **crabpot and `crabpot-runtime`**: from crabpot's repository, at the commit and hashes
   `tools/crabpot/pin.json` names.
2. **ex-workflow**, at the version `runtime-ts/package.json` pins (1.5.3; on npm): the Node package
   installs it from there.
3. **Octopick** 1.0.0, before bantamkit, and that very tarball: `package-lock.json` holds the
   integrity of its bytes, so publish the file the lock was written from
   (`npm publish octopick-1.0.0.tgz`), not a new pack.
4. **bantamkit**, with the script below.

The script checks the first three. Phase 0 refuses until `crabpot-runtime` on PyPI is the pinned
runtime, and until `ex-workflow` and `octopick` on npm have the `npm_integrity` that
`tools/crabpot/pin.json` names. A user's npm has no lock of ours and takes whatever stands under those
names, so a version number alone proves nothing.

Publish Octopick from the tested file and compare by hand:

```bash
echo "sha512-$(openssl dgst -sha512 -binary octopick-1.0.0.tgz | base64)"   # is npm_integrity in pin.json
npm publish octopick-1.0.0.tgz --access public
npm view octopick@1.0.0 dist.integrity                                      # the same value again
```

If npm answers another value, stop: somebody else's package stands under the name, or another file was
published. If the values are equal, publish bantamkit with the script.

Before Octopick is on npm, `publish.sh --dry-run` names it as open, runs the other checks and ends with
exit 3. Set `BANTAMKIT_OCTOPICK_TARBALL=/path/to/octopick-1.0.0.tgz` and it also does the two steps that
install the npm tarball.

### Writing the lock for Octopick before it is on npm

Any change of Octopick after the lock was written: pack and write the lock again. The pin in
`tools/crabpot/pin.json`, its `npm_integrity` included, and the commit in `THIRD_PARTY_NOTICES.txt`
move with it.

1. `tools/crabpot/provision.sh --source octopick=<local clone>` packs the pinned commit.
2. Do not `npm install <tarball>`: it writes a `file:` path. Run a registry on `127.0.0.1` that
   answers `/octopick` with `dist.tarball` = `https://registry.npmjs.org/octopick/-/octopick-<version>.tgz`
   and the tarball's `integrity` and `shasum`, and sends every other request on to npm.
3. In `runtime-ts`: `npm install --save-exact --package-lock-only --registry http://127.0.0.1:<port> octopick@<version>`.
   The lock holds the public address and no local one.

## The asset pack has to be vendored first

The pack lives at the **repository** root, one level above the package root, and no packaging
system can reach outside its own package directory. npm is stricter than hatchling here:
there is no `force-include`, so `assets/` must physically exist under `runtime-ts/` before
the tarball is built.

`scripts/sync-assets.mjs` does this and is wired to `prepack`, so `npm pack` and
`npm publish` both trigger it. It is the Node counterpart of `tools/python-package/hatch_build.py` and
carries the same two rules:

1. **Locate, don't hardcode.** Prefer `../assets` (the checkout) over a populated local
   `assets/` (the already-vendored layout), so a stale vendored copy can never win.
2. **Neither found, or found empty → throw.** A build that cannot include the pack must
   fail, not succeed short. That rule exists because of a Python build that returned 0 and
   shipped an artifact without its data.

The copy is byte-for-byte and stale files are deleted first, because `build_identity` hashes
every byte of the tree — an extra file moves `assets_digest` exactly as surely as a missing
one.

The **`LICENSE` has the same problem and the same fix**, in the same script and by the same
two rules. It is easy to assume otherwise, because npm really does pack `LICENSE`
unconditionally — but only from the *package* root, and this repository's licence is one
level above it. Both vendored copies are gitignored: a tracked second copy is a copy that
drifts.

## One command: `tools/release/publish.sh`

The checklist below is the hand-run form, and it is still what the script does — but doing it
by hand is how job56 happened. **`tools/release/publish.sh` is the whole release in one
command**: test → build → prepublish → npm → PyPI → verify both at once, refusing before it
ships and skipping what is already published.

```bash
tools/release/publish.sh --dry-run    # phases 0-3; nothing leaves the machine
tools/release/publish.sh              # the real thing, from a terminal
```

Seven phases, in this order, because the order is a safety property — everything that can be
checked before the first upload is checked before the first upload:

| phase | what it does |
|---|---|
| 0 preflight | version sites agree, tree clean, toolchain present, PyPI credential present, **and both registries asked what they already carry**, and `crabpot-runtime` on PyPI being the pinned runtime |
| 1 test | the four gates, in two lanes: pytest in the background beside ruff → npm test → conformance `--all`. Every gate reports even when one fails; 0 failures is the bar. Measured 2026-10-30 on one commit (macOS arm64): median 1036 s one after another, 682 s in two lanes |
| 2 build | every artifact, into a **clean directory named for the version**: the npm tarball, the sdist and the pure wheel |
| 3 prepublish | `npx-cold-start.mjs`, `twine check` on every Python file, the asset pack inside each artifact **hashed** against `assets/`, and **the wheel installed into a clean venv and run** (`tools/release/smoke-wheel.sh`: the `compiled` field, the hook's events, then the roster over stdio) |
| 4 npm | `npm publish --access public` (plus `--tag beta` for a prerelease, see below), output streamed live |
| 5 PyPI | `twine upload` of the sdist and the pure wheel, **each by exact filename**, right after npm (a real npm publish failure in phase 4 still stops it) |
| 6 verify both | two lanes **at the same time** (#293), each with its own log and budget: npm — `registry.npmjs.org` directly, then the **published** tarball driven over stdio; PyPI — the per-version endpoint, sha256 of every file against the local build, then an install with the `[mcp]` extra driven over stdio. Each registry is reported on its own line; the phase takes as long as the slower lane |
| 7 summary | what shipped, and what is still yours to do (tag, GitHub release) |

Five properties are worth knowing before you trust it:

- **It is resumable.** A version already on a registry is skipped, never republished — npm
  forbids republishing a version anyway, so skipping is the only correct behaviour and not a
  convenience. This repository has a half-done release in its history: npm carries `0.26.0`
  and PyPI's version list starts at `0.27.0`. Rerunning the script is how that gets finished.
- **It refuses rather than proceeds.** Every refusal above happens while nothing has left the
  machine. The refusals are named one by one, all of them in a single run.
- **There is no secret in it.** npm publishes with no `--otp`: it answers with a callback URL
  you authenticate in a browser, which is why the script streams npm's output straight through
  and never captures it. twine reads its token from `~/.pypirc`, whose *existence* preflight
  checks and whose contents it never reads — a missing credential is a refusal in phase 0, not
  a prompt in phase 5 after npm has already published.
- **Verifying npm no longer gates PyPI** (#293, user ruling 2026-11-07). Verification used to
  sit between the two uploads, and npm's side of it — a registry poll, then `npm install`
  retrying ETARGET out of npm's metadata cache — timed out often enough that releases stopped
  with PyPI never uploaded. Both uploads are irreversible, so that gate could only produce a
  half-done release. Now both go up, then both are verified concurrently; a lane that fails is a
  rerun (which skips both uploads) or, if it persists, a defect in the published artifact.
  `tools/release/test_run_lanes.sh` pins the lane runner.
- **`--dry-run` is a real rehearsal.** It runs phases 0–3 — including a real `npm pack`, a real
  `python -m build` and the cold-start gate — and stops before the first publish.

Two checks in phase 3 exist because nothing else in the repository performs them. The asset
pack is compared **byte for byte** (`tools/release/check-asset-pack.py`): both packaging gates
compare asset *names*, and job56 measured a pack with the right names and the wrong bytes going
through a green build, a green packaging gate and an installed server that advertised a
description and an input schema no commit carries — silently. And both published artifacts are
**driven over real stdio** (`tools/release/roster-probe.mjs`) and compared against `MCP_TOOLS`,
because every local gate rebuilds before it looks, and the artifact that reaches a user is the
one nothing was asking.

Phase 3 also checks what each artifact holds and weighs (`check-artifact.py`, `limits.toml`), uses
the npm tarball from an empty folder, asks npm and PyPI for advisories, and writes `manifest.json`
with each file's sha256, the commit and the pins.

### The PyPI set: the sdist and one pure wheel

PyPI carries, per release, the sdist and the pure `py3-none-any` wheel. The compiled build answers
the same and is no faster while `crabpot-runtime` is pure Python, so a release does not carry it.

`publish.sh --platform-wheels` adds it: a mypyc-compiled wheel for each CPython 3.11-3.14 on
`macosx_11_0_arm64` and on Linux x86_64 and aarch64 (`tools/release/build-wheels.sh`, from the
sdist), 14 files in all, each installed and run on its own platform. It needs `uv` and a running
Docker. [Install → The wheel and the compiled build](install.md#the-wheel-and-the-compiled-build)
says what is in one and how to build it by hand.

### Prereleases: one version, two spellings, and `--tag beta`

A beta is spelled differently on each registry. PyPI takes PEP 440 (`0.37.0b1`). npm takes
semver (`0.37.0-beta.1`). `__init__.py` declares the PEP 440 spelling and `package.json` the
semver one. Phase 0 maps the first onto the second before it compares them:

| `__version__` (PyPI) | npm spelling | npm dist-tag |
|---|---|---|
| `0.37.0a1` | `0.37.0-alpha.1` | `beta` |
| `0.37.0b1` | `0.37.0-beta.1` | `beta` |
| `0.37.0rc2` | `0.37.0-rc.2` | `beta` |
| `0.36.0` | `0.36.0`, unchanged | none, so `latest` |

- **npm-side sites carry the semver spelling.** That means `package.json`, both
  `package-lock.json` version fields, the npm registry URL, the tarball name, the post-publish
  install, and the tag the summary prints (`v0.37.0-beta.1`).
- **PyPI-side sites keep the PEP 440 spelling.** That means the registry URL, the wheel and
  sdist names, and the `tools/python-package/README.md` wheelhouse pin (`bantamkit[mcp]==0.37.0b1`). A
  semver spelling in that pin is refused.
- **A version the mapping does not recognise is left alone** (`.devN`, `.postN`, anything
  else). The version-site check then refuses it, so a guess never goes through.
- **A prerelease goes to npm under `--tag beta`.** Without it, npm moves `latest`, and every
  user config that runs `npx bantamkit-mcp@latest` moves with it. Phase 0 and the dry-run
  print the exact `npm publish` command, and the summary prints `gh release create …
  --prerelease`.
- **A stable version maps to itself and gets no `--tag`, so it runs exactly as before.** The
  same dry-run on an unbumped tree prints the same output before and after this change.

`tools/release/test_version_map.sh` pins the mapping and the dist-tag. It reads both functions
out of `publish.sh` itself. Run it with `bash tools/release/test_version_map.sh`.

**Not covered by this script:** the version-agreement nodes below still compare
`__version__` and `package.json` byte for byte. A beta bump that is correct by this table
therefore fails phase 1 until those nodes learn the same mapping. They live in the runtimes'
suites, and the ruling they enforce ("one number with two declarations") belongs to the user.

## Before you publish

Everything here is verification, and none of it contacts the registry.

```bash
cd runtime-ts
npm test                                    # includes the packaging gate
node ../tools/conformance/run.mjs --all     # both runtimes, every suite
npm pack --dry-run                          # what the tarball would contain
```

Then check, in order:

- [ ] **CI is green on all cells** — `gh run list --branch <branch>`. Read the log, not the
      colour: each cell must print a non-zero test count. A step that never ran prints no
      summary at all, and that is what to look for.
- [ ] **The PR is merged**, so the published version corresponds to a commit on `main`.
- [ ] **`LICENSE` is in the tarball.** `package.json` declares MIT and the text now exists,
      at the **repository** root. npm's documented rule that `LICENSE` is always packed
      regardless of `files` is about the *package* root and does not reach it — measured:
      with the file at the repo root and no vendoring step the listing was 129 files and
      carried no LICENSE. `scripts/sync-assets.mjs` vendors it at `prepack`, which takes the
      listing to 130, and `test/packaging.test.mjs` asserts it byte-for-byte.
- [ ] **`version` is the one you mean.** See the version-float question below.
- [ ] **`npm whoami`** is the account you intend to publish from.
- [ ] **The registry holds what you expect.** `npm view bantamkit-mcp version` answers the last
      release, not the version you are about to publish.
- [ ] **`ex-workflow` is on npm** at the pinned version: `npm view ex-workflow@1.5.3 dist.integrity`
      is its `npm_integrity` in `tools/crabpot/pin.json`.
- [ ] **`octopick` is on npm**, from the tested tarball: `npm view octopick@1.0.0 dist.integrity` is its
      `npm_integrity` in `tools/crabpot/pin.json`.

## Publishing

Requires an explicit decision. Not part of any automated flow.

```bash
cd runtime-ts
npm publish --access public
```

### `npm publish` refuses if the install gate is red

`prepublishOnly` runs `runtime-ts/scripts/gate-before-publish.mjs`, which runs
`tools/conformance/npx-cold-start.mjs` — a real `npm pack`, installed through `npx` into a
cache that has never seen it and driven over stdio — and **exits non-zero if it fails, which
stops the publish before npm packs anything or contacts the registry**. Measured with npm
11.6.2 on a worktree whose `dist/` predated a tool: `npm publish --dry-run` stopped at the
hook, printing `FAIL: npx cold start, 2 failed checks` naming the missing tools, with no
`prepack`, no tarball listing and no `Publishing to …` line after it. The `--offline` arm is
not used; it costs minutes, and a release step nobody will wait for is one somebody will
bypass.

`npm publish --dry-run` is a faithful rehearsal of that refusal: the hook does the same work
and returns the same exit code. Two consequences worth knowing before you type it — it
**compiles `runtime-ts/dist/`** and installs a real tarball into a temp `npx` cache (it still
publishes nothing), and on an already-published version it ends at npm's own
`You cannot publish over the previously published versions`, which is npm refusing, not the
gate.

**What the hook does not cover**, each measured rather than assumed:

- `npm publish --ignore-scripts` skips it silently.
- `npm publish <tarball.tgz>` skips it — npm runs no lifecycle script out of a pre-built
  tarball. Publishing a tarball someone else packed is publishing something nothing checked.
- The PyPI half: `twine upload` has no hook of any kind. (The Python wheel has no compiled
  artifact that can go stale — see the job56 row in [porting.md](porting.md).)
- It gates the **working tree you are standing in**, not the commit or the tag. The merged-PR
  checkbox above is what ties the two together.

Then verify from a clean directory, not from the checkout:

```bash
cd "$(mktemp -d)"
npx -y bantamkit-mcp@<version> --help
```

## Version agreement

This was an open question and it is now decided. Read this before you bump anything.

**`runtime-ts/package.json`'s `version` is where the number is written.**
`tools/crabpot/build-python.py` writes it, in PyPI's spelling, into `__version__` of
`runtime-py/src/bantamkit/__init__.py`, which is build output: do not edit it there. They are one
number with two declarations, never two numbers that happen to match.

*(The paragraph replaced here named the Python declaration `runtime_py.__version__`. There
is no such symbol and there never was — the module is `bantamkit`, the file is
`tools/python-package/src/bantamkit/__init__.py`. That is the calibre of check prose gets, and the
reason the rest of this section is a gate rather than a paragraph.)*

**Why one number.** `build_identity` reports a version alongside a digest of the code
answering, and the whole instrument is worth nothing if that version does not describe that
code. It has already lied once here: `RB-P45`, an editable `v0.25.0` checkout advertising
`0.3.0`, because the string was read from the last *install* instead of the checkout. Two
runtimes sharing one memory store and reporting two different versions is the same defect in
the other runtime's clothes — a client cannot tell which half it is talking to, and the field
that was supposed to disambiguate is the one that differs.

**Why `package.json` holds it.** The Python package is built from the TypeScript package, so the
build can copy the number and nobody writes it twice. `pyproject.toml` names the built
`__init__.py` as its `dynamic` version source, so the wheel's metadata and what the running MCP
server advertises come from the same number.

**A prerelease has two spellings of the one number** (user ruling 2026-10-15).
PyPI requires PEP 440 and npm requires semver, so `__version__ = "0.37.0b1"` is followed by
`"version": "0.37.0-beta.1"` in `package.json` — the mapping `tools/release/publish.sh`
applies (`aN` → `-alpha.N`, `bN` → `-beta.N`, `rcN` → `-rc.N`). Both nodes below compare the
two declarations after that mapping, and a stable version must still be byte-identical. Each
runtime reports its own registry's spelling; see `docs/porting.md`, "a prerelease version's
spelling".

**When they disagree.** The suite goes red before anything is published. `runtime-py/` is then
stale: run `python3 tools/crabpot/build-python.py` again.

**Who notices.** Two nodes, one in each suite, so that either side's test run sees a stale
build:

| runs under | node |
|---|---|
| `pytest runtime-py/tests` | `runtime-py/tests/test_version_agreement.py::test_the_two_version_declarations_agree` |
| `npm test --prefix runtime-ts` | `runtime-ts/test/packaging.test.mjs` → `the two version declarations agree` |

A third node, `test_the_ruling_is_still_written_down`, reads **this section** and fails if it
stops naming both declarations and the nodes above — so the ruling cannot rot into a comment
nobody re-derives while the gate it explains stays behind.

## Things that are not release steps

- **`git tag`.** Tagging is the Python-side release ritual documented in
  [install.md](install.md#releasing-maintainers) and is a separate decision from npm.
- **`npm login` is not authorization.** Being logged in only means an accidental
  `npm publish` would now succeed.
- **Publishing to fix a mistake.** Bump the version and publish again; do not unpublish.

## Consuming without the registry

If publishing is not wanted, the package still works — the team just loses "no install at
all":

```bash
npm pack                                       # -> bantamkit-mcp-<version>.tgz
npx -y --package=./bantamkit-mcp-<version>.tgz bantamkit-mcp
```

Note the form. **`npx ./some.tgz` does not work** — npx execs the bare path and the shell
answers `Permission denied`. The `--package=` form is the one that runs.

Or skip npm entirely and point the client at `node /abs/path/to/dist/cli.js`.
