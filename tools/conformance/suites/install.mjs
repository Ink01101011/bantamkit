/**
 * install — which install shape is running, over fixtures BOTH runtimes are handed.
 *
 * WHY THIS SUITE EXISTS, AND WHAT IT REPLACED. `build_identity` reports `install_shape`,
 * `install_source` and `install_source_exists`, and the obvious way to compare them is to
 * ask two live servers. That comparison is worthless, and it was measured to be worthless:
 * at `c9372ca` the harness's reference ran from an editable install of `runtime-py`
 * (`linked`, an origin that exists, `unavailable == ["git_commit"]`) and its port ran from
 * the checkout (`checkout`, no origin at all, three names in `unavailable`). Same code, two
 * ENVIRONMENTS, and a red run that looked exactly like a code difference. Worse, it would
 * have looked different again on a colleague's machine, and identical on a machine where
 * both were `pip install`ed and `npm i`ed — a case whose colour is decided by how the
 * developer set their laptop up is not an instrument.
 *
 * So the shape is not read off the machine here. Every scenario below builds BOTH halves of
 * a matched install — a real `.dist-info` with a real `direct_url.json` for the reference, a
 * real `node_modules` with npm's real hidden lockfile for the port — and hands each side its
 * own half of the SAME shape. A difference in the answer is then a difference in the code,
 * which is the only kind this repository can act on.
 *
 * THE ORIGINS ARE SHARED ON PURPOSE. Both halves of a scenario record the same absolute
 * path, taken from one `origins/` directory beside the fixtures. That buys the strongest
 * comparison available: `install_source` and the whole `install-source-missing` sentence are
 * compared BYTE FOR BYTE, path included, rather than relativised into agreement. A suite
 * that scrubbed the path would be green for a runtime that printed the wrong one.
 *
 * WHAT IS RULED, AND WHY EACH RULING HAS A COMPANION. Four differences are deliberate and
 * carried in `docs/porting.md`. Three of them are a REFUSAL on one side, and a `ruling:` case
 * only ever proves the two sides still DIFFER — never that either still refuses. So each
 * refusal-shaped ruling is accompanied by a non-ruled case that compares the refusal BIT, and
 * by per-side literals, because a differential over a bit is blind to both sides losing it at
 * once.
 *
 * NOTHING HERE READS THE MACHINE'S OWN INSTALL. Not once. The only fact about this laptop
 * that reaches a case is the scratch directory the fixtures were built in, and that is
 * identical on both sides by construction.
 */
import { spawnSync } from 'node:child_process';
import { eitherForm } from '../lib/recorded.mjs';
import { chmodSync, existsSync, lstatSync, mkdirSync, readdirSync, readFileSync, symlinkSync, writeFileSync } from 'node:fs';
import { dirname, join, relative, sep } from 'node:path';
import { fileURLToPath, pathToFileURL } from 'node:url';
import { j97Suite } from '../lib/g9_j97.mjs';

export const name = 'install';
export const summary = 'install-shape self-diagnosis (AS-7a), over matched constructed installs';

const here = dirname(dirname(fileURLToPath(import.meta.url)));
const REF = join(here, 'ref', 'install_ref.py');

/** The five words, spelled and ordered as both runtimes declare them. */
const VOCABULARY = ['registry', 'local-file', 'linked', 'checkout', 'ephemeral'];

const writeFile = (path, text) => {
  mkdirSync(dirname(path), { recursive: true });
  writeFileSync(path, text, 'utf8');
};
const writeJson = (path, value) => writeFile(path, `${JSON.stringify(value, null, 2)}\n`);

/** npm records a `file:` origin as a RAW path relative to the project, POSIX-separated. */
const fileSpec = (project, target) => `file:${relative(project, target).split(sep).join('/')}`;
const bareSpec = (project, target) => relative(project, target).split(sep).join('/');

// ------------------------------------------------------------------ the two fixture halves

/**
 * The reference half: one real `.dist-info` beside the tree it claims to own.
 *
 * `METADATA` and `RECORD` are written because `importlib.metadata` reads them and a
 * dist-info without them is discovered as a distribution with no name — a case the resolver
 * handles, and not the case any scenario here is about. `directUrl: null` writes no
 * `direct_url.json` at all, which is PEP 610's signal for "came from an index".
 */
function pythonInstalled(root, { directUrl = null, running = null } = {}) {
  const site = join(root, 'site-packages');
  const distInfo = join(site, 'bantamkit-0.25.0.dist-info');
  writeFile(join(distInfo, 'METADATA'), 'Metadata-Version: 2.1\nName: bantamkit\nVersion: 0.25.0\n');
  writeFile(join(distInfo, 'RECORD'), 'bantamkit/__init__.py,,\n');
  writeFile(join(distInfo, 'INSTALLER'), 'pip\n');
  if (directUrl !== null) writeFile(join(distInfo, 'direct_url.json'), JSON.stringify(directUrl));
  const importable = running ?? join(site, 'bantamkit', '__init__.py');
  writeFile(importable, '__version__ = "0.25.0"\n');
  return { site, running: importable };
}

/** The reference half with no installer record anywhere: a tree on the import path. */
function pythonCheckout(root) {
  const site = join(root, 'site-packages');
  mkdirSync(site, { recursive: true });
  const running = join(root, 'tree', 'bantamkit', '__init__.py');
  writeFile(running, '__version__ = "0.25.0"\n');
  return { site, running };
}

/**
 * The port half: `<project>/node_modules/bantamkit-mcp`, with npm's hidden lockfile.
 *
 * `entry: null` writes NO `.package-lock.json` at all — the global-install shape, where the
 * ABSENCE is the evidence. `npx: true` adds the `_npx` marker npm writes into the cache
 * project's own `package.json`, which is a record and not a directory name.
 */
function nodeInstalled(project, { entry = null, npx = false, spec = null, manifest = true } = {}) {
  const packageRoot = join(project, 'node_modules', 'bantamkit-mcp');
  writeJson(join(packageRoot, 'package.json'), { name: 'bantamkit-mcp', version: '0.25.0' });
  const running = join(packageRoot, 'dist', 'mcp', 'identity.js');
  writeFile(running, '// the file that is running\n');
  if (entry !== null) {
    writeJson(join(project, 'node_modules', '.package-lock.json'), {
      name: 'proj',
      lockfileVersion: 3,
      requires: true,
      packages: { 'node_modules/bantamkit-mcp': entry },
    });
  }
  // `spec`: what the project asked npm for (J103-AY, F21 D2). `manifest: false`: no project
  // `package.json` at all, the `npm install -g` shape (npm -g writes none; J103-AR (3a)).
  if (manifest) {
    writeJson(
      join(project, 'package.json'),
      npx
        ? { dependencies: { 'bantamkit-mcp': 'file:../x.tgz' }, _npx: { packages: ['./x.tgz'] } }
        : spec !== null
          ? { name: 'proj', version: '1.0.0', dependencies: { 'bantamkit-mcp': spec } }
          : { name: 'proj', version: '1.0.0' },
    );
  }
  return { running, entry: null };
}

/** The port half with no installer record: a package tree nobody put in a `node_modules`. */
function nodeCheckout(root) {
  writeJson(join(root, 'package.json'), { name: 'bantamkit-mcp', version: '0.25.0' });
  const running = join(root, 'dist', 'mcp', 'identity.js');
  writeFile(running, '// the file that is running\n');
  return { running, entry: null };
}

/** The port half with no `package.json` above the running file at all. */
function nodeUnowned(root) {
  const running = join(root, 'nowhere', 'identity.js');
  writeFile(running, '// the file that is running\n');
  return { running, entry: null };
}

// ------------------------------------------------------------------------- the scenarios

/**
 * Build every matched fixture under one root and return the manifest both sides read.
 *
 * The origins live in one directory shared by the two halves, so a scenario's recorded path
 * is the SAME STRING on both sides and every sentence carrying it is byte-comparable.
 */
function buildScenarios(root) {
  const origins = join(root, 'origins');
  const liveArchive = join(origins, 'bantamkit-0.25.0.tar.gz');
  writeFile(liveArchive, 'not really an archive, and nothing here opens it\n');
  const liveTree = join(origins, 'src-tree');
  writeFile(join(liveTree, 'marker.txt'), 'the tree a linked install still reads\n');
  // Never created. This is AS-7's measured incident: a tarball under a scratch directory
  // that no longer exists, recorded by an installer that will never look at it again.
  const goneArchive = join(origins, 'gone', 'bantamkit-mcp-0.25.0.tgz');
  // A regular file with a path underneath it: the origin is not merely absent, the lookup
  // hits ENOTDIR. Both runtimes must still call that "not there" rather than "could not look".
  const notADirectory = join(origins, 'a-file');
  writeFile(notADirectory, 'a regular file\n');
  const underAFile = join(notADirectory, 'bantamkit-0.25.0.tgz');
  // AND THE OTHER SIDE OF THAT LINE, which is the case this suite was missing until it was
  // hunted for. Every scenario above reaches "the origin is not there", and an errno set
  // widened until EVERY failure means "gone" would pass all of them — the vacuity J46-12
  // found in its own draft. This origin EXISTS behind a directory nobody may enter, so a
  // runtime that answers `false` for it is reporting a deleted tarball where the truth is a
  // stat that never happened. `Path.exists()` raises here (EACCES is not in
  // `pathlib._ignore_error`) and `originState` reports `present: null`; neither may fire the
  // condition, and neither may say `false`.
  const denied = join(origins, 'denied');
  const behindADeniedDirectory = join(denied, 'bantamkit-0.25.0.tgz');
  writeFile(behindADeniedDirectory, 'an origin that is really there\n');

  const scenarios = [];
  const add = (id, py, node) => scenarios.push({ id, py, node });
  const py = (id, options) => pythonInstalled(join(root, 'py', id), options);
  const nd = (id, options) => nodeInstalled(join(root, 'node', id), options);
  const project = (id) => join(root, 'node', id);
  const url = (path) => pathToFileURL(path).href;

  // --------------------------------------------------------------- the five shapes agree

  // No `direct_url.json` on one side, no lockfile record on the other. Both absences are
  // positive evidence, and both resolve to the one shape with a registry to reinstall from.
  add('registry', py('registry'), nd('registry', { entry: null }));

  add(
    'local-file-present',
    py('local-file-present', { directUrl: { url: url(liveArchive), archive_info: {} } }),
    nd('local-file-present', { entry: { version: '0.25.0', resolved: fileSpec(project('local-file-present'), liveArchive) } }),
  );

  // THE MEASURED INCIDENT, on both sides at once.
  add(
    'local-file-gone',
    py('local-file-gone', { directUrl: { url: url(goneArchive), archive_info: {} } }),
    nd('local-file-gone', { entry: { version: '0.25.0', resolved: fileSpec(project('local-file-gone'), goneArchive) } }),
  );

  // The same finding reached through a different errno.
  add(
    'local-file-under-a-file',
    py('local-file-under-a-file', { directUrl: { url: url(underAFile), archive_info: {} } }),
    nd('local-file-under-a-file', { entry: { version: '0.25.0', resolved: fileSpec(project('local-file-under-a-file'), underAFile) } }),
  );

  // A name longer than a file can have is a file that is not there.
  const tooLong = join(root, `${'a'.repeat(300)}.tgz`);
  add(
    'local-file-name-too-long',
    py('local-file-name-too-long', { directUrl: { url: url(tooLong), archive_info: {} } }),
    nd('local-file-name-too-long', { entry: { version: '0.25.0', resolved: fileSpec(project('local-file-name-too-long'), tooLong) } }),
  );

  add(
    'local-file-denied',
    py('local-file-denied', { directUrl: { url: url(behindADeniedDirectory), archive_info: {} } }),
    nd('local-file-denied', { entry: { version: '0.25.0', resolved: fileSpec(project('local-file-denied'), behindADeniedDirectory) } }),
  );

  // An editable install here, a `link: true` lockfile entry there. The reference's editable
  // branch is ownership by CONTAINMENT, so the running file has to sit inside the tree.
  add(
    'linked',
    py('linked', {
      directUrl: { url: url(liveTree), dir_info: { editable: true } },
      running: join(liveTree, 'bantamkit', '__init__.py'),
    }),
    nd('linked', { entry: { resolved: bareSpec(project('linked'), liveTree), link: true } }),
  );

  add('checkout', pythonCheckout(join(root, 'py', 'checkout')), nodeCheckout(join(root, 'node', 'checkout', 'tree')));

  // A `git+https:` origin is neither an index nor a path on EITHER side, and both refuse
  // with the same sentence. This is the refusal-bit companion the invariant demands: it is
  // the case that goes red if one side quietly stops refusing, which no `ruling:` can see.
  const gitOrigin = 'git+https://github.com/example/bantamkit.git@abc123def456';
  add(
    'git-origin',
    py('git-origin', { directUrl: { url: gitOrigin, vcs_info: { vcs: 'git', commit_id: 'abc123def456' } } }),
    nd('git-origin', { entry: { version: '0.25.0', resolved: gitOrigin } }),
  );

  // D2 (#316 J103-AY, on J103-AR (3a)): an explicit http(s) archive URL. pip records it in
  // `direct_url.json`; npm writes the same https `resolved` for a registry install, but the
  // project's own `package.json` keeps the spec it was handed, the URL. Both refuse alike.
  const httpOrigin = 'https://registry.npmjs.org/bantamkit-mcp/-/bantamkit-mcp-0.25.0.tgz';
  add(
    'http-origin',
    py('http-origin', { directUrl: { url: httpOrigin, archive_info: {} } }),
    nd('http-origin', { entry: { version: '0.25.0', resolved: httpOrigin }, spec: httpOrigin }),
  );
  // ... and the same https `resolved` under a version range is a registry install on both.
  add(
    'registry-range',
    py('registry-range'),
    nd('registry-range', { entry: { version: '0.25.0', resolved: httpOrigin }, spec: '^0.25.0' }),
  );

  // ------------------------------------------------------- the deliberate divergences

  // D2 under `npm install -g`: no project manifest records the spec (npm -g writes none), so
  // the port cannot tell a URL install from a registry one and answers `registry`.
  add(
    'http-origin-global',
    py('http-origin-global', { directUrl: { url: httpOrigin, archive_info: {} } }),
    nd('http-origin-global', { entry: { version: '0.25.0', resolved: httpOrigin }, manifest: false }),
  );

  // D1: an `npx` cache filled from a tarball that is gone. Shape is the ENVIRONMENT and the
  // origin is the ORIGIN, and the measured incident is both at once — so the port answers
  // `ephemeral` while the origin survives in `install_source` and the condition still fires.
  // The reference has no such record to read and answers `local-file` for the same origin.
  add(
    'npx-cache-gone',
    py('npx-cache-gone', { directUrl: { url: url(goneArchive), archive_info: {} } }),
    nd('npx-cache-gone', {
      entry: { version: '0.25.0', resolved: fileSpec(project('npx-cache-gone'), goneArchive) },
      npx: true,
    }),
  );

  // D3 (#316 J103-AY, on J103-AR (3b)): no `package.json` anywhere above the running file.
  // Node runs such a build and no installer put it there: `checkout` on both, as a tree on
  // `sys.path` no installer RECORD lists is on the reference.
  add('unowned-file', pythonCheckout(join(root, 'py', 'unowned-file')), nodeUnowned(join(root, 'node', 'unowned-file')));

  return { scenarios, origins: { liveArchive, liveTree, goneArchive, underAFile, denied, behindADeniedDirectory } };
}

// ------------------------------------------------------------------------------ comparison

/** Compare each side to a typed constant — the only shape a symmetric regression reddens. */
function literalCases(pySide, nodeSide, label, expected, kind = 'json') {
  return [
    { name: `${label} — the reference`, kind, expected, actual: pySide },
    { name: `${label} — the port`, kind, expected, actual: nodeSide },
  ];
}

export async function run(ctx) {
  const identity = await import(pathToFileURL(join(ctx.runtimeTs, 'dist', 'mcp', 'identity.js')).href);
  const status = await import(pathToFileURL(join(ctx.runtimeTs, 'dist', 'mcp', 'status.js')).href);

  const root = join(ctx.scratch, 'install');
  const { scenarios, origins } = buildScenarios(root);

  const nodeAnswers = {};
  const reference = (() => {
    // The denied directory is closed for exactly as long as both sides are being asked, and
    // reopened in a `finally` so a throw anywhere in here cannot leave harness scratch
    // undeletable. Both runtimes see the SAME mode, which is the whole point of the scenario.
    //
    // platform-checked: `0o000` denies nothing on Windows, and this suite already knows it —
    // the `local-file-denied` comparison further down is SKIPPED with a note whenever either
    // side's stat got through, naming root and Windows as the two places that happens. So the
    // scenario loses its teeth there rather than failing there, and it loses them out loud.
    // What this marker adds is the part the gate could see: the Windows sentence lived 140
    // lines away from the construct, and nothing joined the two.
    chmodSync(origins.denied, 0o000);
    try {
      for (const scenario of scenarios) {
        try {
          const install = identity.deriveInstall(scenario.node.running, scenario.node.entry);
          const condition = status.installSourceCondition(install);
          const stat = install.source === null ? null : identity.originState(install.source);
          nodeAnswers[scenario.id] = {
            refused: false,
            shape: install.shape,
            source: install.source,
            source_reason: install.sourceReason,
            source_exists: stat === null ? null : stat.present,
            condition: condition === null ? null : { key: condition.key, sentence: condition.sentence },
          };
        } catch (error) {
          if (!(error instanceof identity.Undetermined)) throw error;
          nodeAnswers[scenario.id] = { refused: true, refusal: error.message };
        }
      }
      return ctx.runPython(REF, { scenarios });
    } finally {
      chmodSync(origins.denied, 0o755);
    }
  })();
  const pyAnswers = reference.answers;

  const cases = [];
  const notes = [];
  const pair = (id) => [pyAnswers[id], nodeAnswers[id]];

  // ------------------------------------------------------------------ the closed vocabulary

  cases.push({
    name: 'install: the five words are the five words, in the same order',
    kind: 'json',
    expected: reference.shapes,
    actual: [...identity.INSTALL_SHAPES],
  });
  // The vocabulary is spelled out twice, once per runtime, so a word changed on both sides at
  // once leaves the case above green. These two are what see that.
  cases.push(...literalCases(reference.shapes, [...identity.INSTALL_SHAPES], 'install: the vocabulary against a literal', VOCABULARY));

  // --------------------------------------------- everything the two runtimes must agree on

  const AGREE = [
    'registry',
    'local-file-present',
    'local-file-gone',
    'local-file-under-a-file',
    'local-file-name-too-long',
    'linked',
    'checkout',
    'git-origin',
    'http-origin',
    'registry-range',
    'unowned-file',
  ];
  for (const id of AGREE) {
    const [py, nd] = pair(id);
    // The whole answer, field for field, path included — not a summary of it. ONE
    // substitution, on ONE scenario: `registry`'s `source_reason` is `docs/porting.md`'s row
    // D4, so both sides' copies are replaced by the same marker here and the sentences
    // themselves are compared — ruled, and then unruled on the halves the ruling does not
    // license — in the divergence block below. Every other field of every other scenario
    // reaches this comparison as the runtime produced it.
    const compared = (answer) => (id === 'registry' || id === 'registry-range' ? { ...answer, source_reason: '<compared in the D4 block>' } : answer);
    cases.push({
      name: `install: ${id} — the same shape, origin, reason and condition on both sides`,
      kind: 'json',
      expected: compared(py),
      actual: compared(nd),
    });
  }

  // The condition's KEY, pinned per side, because both sides carry the token as a literal and
  // a differential cannot see it renamed on both at once.
  cases.push(
    ...literalCases(
      pyAnswers['local-file-gone'].condition?.key ?? null,
      nodeAnswers['local-file-gone'].condition?.key ?? null,
      'install: the condition key against a literal',
      'install-source-missing',
      'string',
    ),
  );

  // THE MEASURED INCIDENT, asserted as a property rather than as a repeat of the diff above:
  // the sentence names the path that is gone. A condition that fired but said "an origin is
  // missing" would satisfy every comparison in this file and be worthless to the operator.
  cases.push(
    ...literalCases(
      `${pyAnswers['local-file-gone'].condition?.sentence?.includes(origins.goneArchive)}`,
      `${nodeAnswers['local-file-gone'].condition?.sentence?.includes(origins.goneArchive)}`,
      'install: the dangling-origin sentence names the path that is gone',
      'true',
      'string',
    ),
  );
  // And the remedy is a reinstall BY NAME rather than an update run — the J46-4 shape, which
  // exits 0 having changed nothing where a dangling `file:` install lives.
  cases.push(
    ...literalCases(
      `${/reinstall bantamkit by name from a package registry/.test(pyAnswers['local-file-gone'].condition?.sentence ?? '')}`,
      `${/reinstall bantamkit by name from a package registry/.test(nodeAnswers['local-file-gone'].condition?.sentence ?? '')}`,
      'install: the remedy is a reinstall by name, never an update in place',
      'true',
      'string',
    ),
  );

  // A live origin is not a finding, on either side. The pair is what proves the condition is
  // conditional; the case above alone would be satisfied by a condition that always fires.
  cases.push(
    ...literalCases(
      `${pyAnswers['local-file-present'].condition}`,
      `${nodeAnswers['local-file-present'].condition}`,
      'install: a live origin fires nothing',
      'null',
      'string',
    ),
  );

  // ------------------------------------ "not there" against "could not look", on both sides

  /**
   * THE CASE THIS SUITE WAS MISSING, AND IT WAS FOUND BY LOOKING FOR IT.
   *
   * Every other scenario here reaches "the origin is not there", so an errno set widened
   * until EVERY stat failure means "gone" would pass all of them — the exact vacuity J46-12
   * found in its own draft, one layer up. This origin EXISTS, behind a directory nobody may
   * enter. A runtime that answers `false` for it reports a deleted tarball where the truth is
   * a stat that never happened, and would fire `install-source-missing` at an operator whose
   * install is fine.
   *
   * THE SKIP IS NARROW, for the same reason it is narrow in the two unit suites: it fires
   * only where the stat genuinely SUCCEEDED — running as root, or a filesystem that ignores
   * the mode, which is Windows — and never where a side answered `false`. A skip that bailed
   * out on anything but `null` would let the regression through silently, which is the shape
   * that was measured to do exactly that.
   */
  const denied = { py: pyAnswers['local-file-denied'], nd: nodeAnswers['local-file-denied'] };
  if (denied.py.source_exists === true || denied.nd.source_exists === true) {
    notes.push(
      'local-file-denied: SKIPPED — a stat got through a 0o000 directory on this filesystem ' +
        `(reference ${JSON.stringify(denied.py.source_exists)}, port ${JSON.stringify(denied.nd.source_exists)}), ` +
        'so there is nothing here to deny and the comparison would prove nothing. This is the ' +
        'expected outcome as root and on Windows; a `false` from either side is NOT skipped.',
    );
  } else {
    cases.push({
      name: 'install: an origin that could not be STATTED is not an origin that is gone',
      kind: 'json',
      expected: denied.py,
      actual: denied.nd,
    });
    cases.push(
      ...literalCases(
        `exists=${JSON.stringify(denied.py.source_exists)} condition=${JSON.stringify(denied.py.condition)}`,
        `exists=${JSON.stringify(denied.nd.source_exists)} condition=${JSON.stringify(denied.nd.condition)}`,
        'install: a denied stat reports neither a missing origin nor a condition',
        'exists=null condition=null',
        'string',
      ),
    );
  }

  // -------------------------------------------------------- the refusal BIT, before any word

  // A ruling proves the two sides still DIFFER. It cannot prove either still refuses, and
  // three of the four rows in `docs/porting.md` are a refusal on one side. This is the bit.
  //
  // Two cases, and the split is deliberate. The differential covers every scenario the two
  // runtimes are supposed to answer the same way about — including `git-origin`, where both
  // refuse — and it is NOT narrowed around the ruled pair: `http-origin-global` is held out
  // because it is the divergence itself, and it is pinned per side just below, against a
  // literal, where a differential could never see it at all. (`http-origin` and `unowned-file`
  // were held out until #316 J103-AY made them answer alike.)
  const RULED_REFUSALS = new Set(['http-origin-global']);
  const refusalBits = (answers) =>
    Object.fromEntries(scenarios.filter((s) => !RULED_REFUSALS.has(s.id)).map((s) => [s.id, answers[s.id].refused === true]));
  cases.push({
    name: 'install: which scenarios refuse — the bit, not the sentence',
    kind: 'json',
    expected: refusalBits(pyAnswers),
    actual: refusalBits(nodeAnswers),
  });
  const bitsOf = (answers) => ({
    'git-origin': answers['git-origin'].refused,
    'http-origin': answers['http-origin'].refused,
    'unowned-file': answers['unowned-file'].refused,
    'http-origin-global': answers['http-origin-global'].refused,
  });
  cases.push({
    name: 'install: the three refusal bits against a literal — the reference',
    kind: 'json',
    expected: { 'git-origin': true, 'http-origin': true, 'unowned-file': false, 'http-origin-global': true },
    actual: bitsOf(pyAnswers),
  });
  cases.push({
    name: 'install: the three refusal bits against a literal — the port',
    kind: 'json',
    expected: { 'git-origin': true, 'http-origin': true, 'unowned-file': false, 'http-origin-global': false },
    actual: bitsOf(nodeAnswers),
  });

  // ------------------------------------------------------------- the four ruled divergences

  // D1 — the environment word.
  cases.push({
    name: 'install: an npx cache filled from a tarball is `ephemeral` on the port and `local-file` on the reference',
    kind: 'string',
    expected: pyAnswers['npx-cache-gone'].shape,
    actual: nodeAnswers['npx-cache-gone'].shape,
    ruling:
      'RULED DIFFERENT, and carried in `docs/porting.md`. npm writes an `_npx` marker into ' +
      "the cache project's own `package.json`, so an ephemeral environment is a RECORD the " +
      'port can read. `pipx run` and `uvx` leave no equivalent — telling one of their ' +
      'environments from an ordinary venv would mean pattern-matching cache directory names, ' +
      'which is a guess, and this surface does not guess. The word is declared in BOTH ' +
      'vocabularies so a consumer handles one set of five. Note what does NOT differ: the ' +
      'origin survives the environment word, so `install_source`, `install_source_exists` and ' +
      'the whole condition sentence are compared unruled in the case below.',
  });
  // The companion, and it is the half that matters: the environment word did not eat the
  // finding. The measured incident is BOTH at once — an npx cache filled from a tarball that
  // is gone — so the condition must still fire and still name the path on both sides.
  cases.push({
    name: 'install: the npx cache keeps the origin the environment word did not replace',
    kind: 'json',
    expected: {
      source: pyAnswers['npx-cache-gone'].source,
      source_exists: pyAnswers['npx-cache-gone'].source_exists,
      condition: pyAnswers['npx-cache-gone'].condition,
    },
    actual: {
      source: nodeAnswers['npx-cache-gone'].source,
      source_exists: nodeAnswers['npx-cache-gone'].source_exists,
      condition: nodeAnswers['npx-cache-gone'].condition,
    },
  });

  // D2 under `npm install -g` — a refusal on one side, a shape on the other.
  cases.push({
    name: 'install: an http(s) origin under npm install -g is refused by the reference and is `registry` on the port',
    kind: 'string',
    expected: pyAnswers['http-origin-global'].refusal,
    actual: nodeAnswers['http-origin-global'].shape,
    ruling:
      'FORCED (platform: what each installer writes down), narrowed by #316 J103-AY on J103-AR (3a) ' +
      'and carried in `docs/porting.md`. pip writes a PEP 610 `direct_url.json` ONLY for an install ' +
      'that did not come from an index, so an https URL there is an explicit archive URL, which the ' +
      'reference refuses. npm writes the same https `resolved` URL for a registry install and for an ' +
      'explicit tarball URL; in a project the project\'s own `package.json` keeps the spec it was ' +
      'handed, and the port reads it and refuses alike (`http-origin`, compared unruled above). ' +
      '`npm install -g` writes no root manifest (measured, npm 11.6.2), so there the spec is ' +
      'recorded nowhere and the port answers `registry` rather than guess which index was ' +
      'configured. Either way the origin is REMOTE, never the dangling-local-path defect.',
  });

  // D4 — the `registry` reason, one clause apart.
  cases.push({
    name: 'install: the registry reason names PEP 610 on the reference and npm on the port',
    kind: 'string',
    expected: pyAnswers['registry'].source_reason,
    actual: nodeAnswers['registry'].source_reason,
    ruling:
      'RULED DIFFERENT, one clause, and carried in `docs/porting.md`. The first clause and the ' +
      'closing sentence are byte-identical; the middle names the MECHANISM that makes an ' +
      'absence evidence, and the two mechanisms are different files written by different ' +
      'installers. Copying the reference sentence verbatim would have a Node server citing ' +
      'PEP 610, which is how `git_commit` diverged on a noun. The two halves that must NOT ' +
      'drift are compared unruled below.',
  });
  // The halves the ruling does not license: same first clause, same closing sentence.
  const clauses = (reason) => [reason.split(':')[0], reason.split('. ').slice(-1)[0]];
  cases.push({
    name: 'install: the registry reason opens and closes identically on both sides',
    kind: 'json',
    expected: clauses(pyAnswers['registry'].source_reason),
    actual: clauses(nodeAnswers['registry'].source_reason),
  });

  // ------------------------------------------------------------------------------- notes

  // =============================================== `--install cursor` OVER A HOST FILE (J65-18)
  //
  // #118, #136, #138: what the three file-writing hosts' writer does to SOMEBODY ELSE'S bytes.
  // Driven as PROCESSES (`cli_ref.py` / `dist/cli.js`) into a throwaway HOME per side, the way
  // `hooks.mjs` drives `--install-hooks`; the one ruled string — the recorded command, which
  // names each runtime's own interpreter — is masked out of the written file before the bytes
  // are compared, and everything the ruling does not license is pinned per side.
  {
    const CLI_REF = join(here, 'ref', 'cli_ref.py');
    const CLI = join(ctx.runtimeTs, 'dist', 'cli.js');
    const SCRUBBED = ['BANTAMKIT_MEMORY_DIR', 'BANTAMKIT_ASSETS', 'COLUMNS', 'LINES'];
    const dec = (buf) => new TextDecoder('utf-8', { fatal: false }).decode(buf);
    const unb64 = (b64) => Buffer.from(b64 ?? '', 'base64');
    const runNode = ({ argv, cwd, home }) => {
      const env = { ...process.env, HOME: home, USERPROFILE: home };
      for (const key of SCRUBBED) delete env[key];
      const r = spawnSync(process.execPath, [CLI, ...argv], { cwd, env, input: '', timeout: 120_000, maxBuffer: 64 * 1024 * 1024 });
      if (r.error) throw r.error;
      return { stdout: r.stdout, stderr: r.stderr, exit: r.status };
    };
    const runPy = ({ argv, cwd, home }) => {
      const env = { HOME: home, USERPROFILE: home };
      for (const key of SCRUBBED) env[key] = null;
      const answer = ctx.runPython(CLI_REF, { argv, cwd, env, timeout: 120, stdin: '' });
      if (answer.error) throw new Error(`cli_ref.py: ${answer.error}`);
      return { stdout: unb64(answer.stdout), stderr: unb64(answer.stderr), exit: answer.exit };
    };
    const run = { py: runPy, node: runNode };
    const hostRoot = join(root, 'host-file');
    const cwd = join(hostRoot, 'cwd');
    mkdirSync(cwd, { recursive: true });
    const homes = (id) => {
      const out = { py: join(hostRoot, id, 'py'), node: join(hostRoot, id, 'node') };
      for (const h of Object.values(out)) mkdirSync(join(h, '.cursor'), { recursive: true });
      return out;
    };
    const config = (h) => join(h, '.cursor', 'mcp.json');
    const seedBoth = (hs, text) => {
      for (const h of Object.values(hs)) writeFileSync(config(h), text, 'utf8');
    };
    const mask = (text, h) => text.split(h).join('<HOME>');
    /** The written file with the one ruled object — our own entry — replaced by a marker. */
    const maskedDoc = (h) => {
      const text = readFileSync(config(h), 'utf8');
      const masked = text.replace(/    "bantamkit": \{\n[\s\S]*?\n    \}/, '    "bantamkit": <ENTRY>');
      if (masked === text) throw new Error(`install/host-file: no bantamkit entry to mask in ${config(h)}:\n${text}`);
      return masked;
    };
    const backupsIn = (h) => readdirSync(join(h, '.cursor')).filter((n) => n.includes('.backup-')).sort();
    const dated = (name) => name.replace(/\d{4}-\d{2}-\d{2}/, '<DATE>');
    /** THE REDIRECT, from the runtime's own report: nothing is read until it names the throwaway home. */
    const assertRedirect = (id, side, r, h) => {
      const text = dec(r.stdout) + dec(r.stderr);
      if (!text.includes(h)) throw new Error(`install/${id}: the ${side} run did not name ${h}:\n${text}`);
    };
    const both = (id, hs, argv) => {
      const out = {};
      for (const side of ['py', 'node']) {
        out[side] = run[side]({ argv, cwd, home: hs[side] });
        assertRedirect(id, side, out[side], hs[side]);
      }
      return out;
    };

    // ---- #118: every foreign byte that is DATA comes back — big int, float spelling, key order
    {
      const id = 'install-foreign-bytes';
      const hs = homes(id);
      seedBoth(
        hs,
        '{"zzz": 1, "mcpServers": {"other": {"command": "x", "port": 12345678901234567890, "ratio": 1.0, "e": 1e5, "env": {"K": "ไทย 🎉"}}}, "9": "int-like key"}\n',
      );
      const r = both(id, hs, ['--install', 'cursor']);
      cases.push({
        name: 'install-foreign-bytes: the written mcp.json, byte for byte, with the ruled entry masked',
        kind: 'bytes',
        expected: maskedDoc(hs.py),
        actual: maskedDoc(hs.node),
      });
      const kept = (h, exit) => {
        const text = readFileSync(config(h), 'utf8');
        let parses = true;
        try {
          JSON.parse(text);
        } catch {
          parses = false;
        }
        return {
          exit,
          parses,
          bigInt: text.includes('"port": 12345678901234567890'),
          floatSpelling: text.includes('"ratio": 1.0'),
          exponentAsPythonSpellsIt: text.includes('"e": 100000.0'),
          // Off the TEXT: `Object.keys(JSON.parse(...))` would itself put `"9"` first — the
          // reordering this case exists to rule out — on both sides alike.
          keyOrder: [...text.matchAll(/^ {2}"([^"]+)":/gm)].map((m) => m[1]),
          backups: backupsIn(h).map(dated),
        };
      };
      cases.push(
        ...literalCases(kept(hs.py, r.py.exit), kept(hs.node, r.node.exit), 'install-foreign-bytes: numbers, key order and the backup, against a literal', {
          exit: 0,
          parses: true,
          bigInt: true,
          floatSpelling: true,
          exponentAsPythonSpellsIt: true,
          keyOrder: ['zzz', 'mcpServers', '9'],
          backups: ['mcp.json.backup-<DATE>'],
        }),
      );
    }

    // ---- #118, the remainder (J66-7): the host's TEXT survives — literal UTF-8, its own indent
    //
    // An install that adds one key leaves every other byte spelled as the user wrote it: Thai
    // and an emoji stay literal (no `\uXXXX`), the file keeps its indent unit (4 spaces, a tab),
    // and five escape spellings land the way `ensure_ascii=False` writes them — an escaped Thai
    // letter comes back literal, a lone surrogate stays escaped (UTF-8 cannot carry it), an
    // escaped backslash before `u0e01` stays two characters, DEL and U+2028 are literal. Bytes
    // side to side (the ruled command masked), and the masked text against a LITERAL per side,
    // because a regression landing in both runtimes at once keeps the side-to-side compare green.
    // `--install-hooks` shares the writer, so the settings file gets the same two checks.
    {
      const SEED =
        '{\n»"mcpServers": {\n»»"other": {\n»»»"command": "x",\n' +
        '»»»"env": {"K": "ไทย 🎉", "E": "\\u0e01", "L": "\\ud800", "B": "\\\\u0e01", ' +
        '"D": "\\u007f", "S": "\\u2028"}\n»»}\n»},\n»"note": "สวัสดี"\n}\n';
      const OTHER =
        '»»"other": {\n»»»"command": "x",\n»»»"env": {\n' +
        '»»»»"K": "ไทย 🎉",\n»»»»"E": "ก",\n»»»»"L": "\\ud800",\n»»»»"B": "\\\\u0e01",\n' +
        '»»»»"D": "\x7f",\n»»»»"S": "\u2028"\n»»»}\n»»}';
      const WRITTEN = `{\n»"mcpServers": {\n${OTHER},\n»»"bantamkit": <ENTRY>\n»},\n»"note": "สวัสดี"\n}\n`;
      const maskEntry = (text) => text.replace(/^([ \t]+)"bantamkit": \{\n[\s\S]*?\n\1\}/m, '$1"bantamkit": <ENTRY>');
      for (const [label, unit] of [
        ['4 spaces', '    '],
        ['a tab', '\t'],
      ]) {
        const id = `install-host-text (${label})`;
        const hs = homes(`install-host-text-${unit === '\t' ? 'tab' : 'spaces'}`);
        seedBoth(hs, SEED.replaceAll('»', unit));
        both(id, hs, ['--install', 'cursor']);
        const written = { py: maskEntry(readFileSync(config(hs.py), 'utf8')), node: maskEntry(readFileSync(config(hs.node), 'utf8')) };
        cases.push({ name: `${id}: the written mcp.json, byte for byte, with the ruled entry masked`, kind: 'bytes', expected: written.py, actual: written.node });
        cases.push(...literalCases(written.py, written.node, `${id}: the written mcp.json against a literal`, WRITTEN.replaceAll('»', unit), 'bytes'));
      }
      {
        const id = 'install-host-text (--install-hooks, 4 spaces)';
        const hs = homes('install-host-text-hooks');
        const settings = (h) => join(h, '.claude', 'settings.json');
        for (const h of Object.values(hs)) {
          mkdirSync(join(h, '.claude'), { recursive: true });
          writeFileSync(settings(h), SEED.replaceAll('»', '    '), 'utf8');
        }
        both(id, hs, ['--install-hooks', '--yes']);
        // The ruled string here is the hook COMMAND (each runtime's own interpreter).
        const maskHook = (text) => text.replace(/"command": "[^"\n]*--hook"/g, '"command": <HOOK>');
        const written = { py: maskHook(readFileSync(settings(hs.py), 'utf8')), node: maskHook(readFileSync(settings(hs.node), 'utf8')) };
        cases.push({ name: `${id}: the written settings.json, byte for byte, with the ruled hook command masked`, kind: 'bytes', expected: written.py, actual: written.node });
        // Everything before the `hooks` key we added is the user's, and must read back verbatim.
        const head = (text) => text.slice(0, text.indexOf(',\n    "hooks": {'));
        cases.push(
          ...literalCases(
            head(written.py),
            head(written.node),
            `${id}: the user's part of settings.json against a literal`,
            `{\n    "mcpServers": {\n${OTHER.replaceAll('»', '    ')}\n    },\n    "note": "สวัสดี"`,
            'bytes',
          ),
        );
      }
      // A host file whose lines end in a bare CR (classic Mac): the reference reads it through
      // universal newlines, so `\r` breaks a line and the 4-space unit is found. The port once
      // split on `\n` only, saw one line and wrote two spaces (review J66-12 B1). Both writers
      // (`--install`, `--install-hooks`) go through the one `writeConfig`, so both are seeded.
      // Bytes side to side, and the 4-space text against a literal per side.
      {
        const CR_SEED = '{\r    "mcpServers": {\r        "other": {"command": "x"}\r    }\r}\r';
        const CR_OTHER = '        "other": {\n            "command": "x"\n        }';
        {
          const id = 'install-host-text (bare CR line ends)';
          const hs = homes('install-host-text-cr');
          seedBoth(hs, CR_SEED);
          both(id, hs, ['--install', 'cursor']);
          const written = { py: maskEntry(readFileSync(config(hs.py), 'utf8')), node: maskEntry(readFileSync(config(hs.node), 'utf8')) };
          cases.push({ name: `${id}: the written mcp.json, byte for byte, with the ruled entry masked`, kind: 'bytes', expected: written.py, actual: written.node });
          cases.push(
            ...literalCases(
              written.py,
              written.node,
              `${id}: the written mcp.json against a literal`,
              `{\n    "mcpServers": {\n${CR_OTHER},\n        "bantamkit": <ENTRY>\n    }\n}\n`,
              'bytes',
            ),
          );
        }
        {
          const id = 'install-host-text (--install-hooks, bare CR line ends)';
          const hs = homes('install-host-text-hooks-cr');
          const settings = (h) => join(h, '.claude', 'settings.json');
          for (const h of Object.values(hs)) {
            mkdirSync(join(h, '.claude'), { recursive: true });
            writeFileSync(settings(h), CR_SEED, 'utf8');
          }
          both(id, hs, ['--install-hooks', '--yes']);
          const maskHook = (text) => text.replace(/"command": "[^"\n]*--hook"/g, '"command": <HOOK>');
          const written = { py: maskHook(readFileSync(settings(hs.py), 'utf8')), node: maskHook(readFileSync(settings(hs.node), 'utf8')) };
          cases.push({ name: `${id}: the written settings.json, byte for byte, with the ruled hook command masked`, kind: 'bytes', expected: written.py, actual: written.node });
          const head = (text) => text.slice(0, text.indexOf(',\n    "hooks": {'));
          cases.push(
            ...literalCases(head(written.py), head(written.node), `${id}: the user's part of settings.json against a literal`, `{\n    "mcpServers": {\n${CR_OTHER}\n    }`, 'bytes'),
          );
        }
      }
    }

    // ---- #118: a number JSON cannot carry is refused by name, and nothing is written
    {
      const id = 'install-non-finite';
      const hs = homes(id);
      const text = '{"mcpServers": {"other": {"command": "x", "huge": 1e400}}}\n';
      seedBoth(hs, text);
      const r = both(id, hs, ['--install', 'cursor']);
      cases.push({
        name: 'install-non-finite: the same refusal, on the same stream, with the same exit code',
        kind: 'json',
        expected: { stdout: mask(dec(r.py.stdout), hs.py), stderr: mask(dec(r.py.stderr), hs.py), exit: r.py.exit },
        actual: { stdout: mask(dec(r.node.stdout), hs.node), stderr: mask(dec(r.node.stderr), hs.node), exit: r.node.exit },
      });
      const refused = (h, out) => ({
        exit: out.exit,
        stdout: dec(out.stdout),
        stderr: mask(dec(out.stderr), h),
        fileByteIdentical: readFileSync(config(h), 'utf8') === text,
        backups: backupsIn(h),
      });
      cases.push(
        ...literalCases(refused(hs.py, r.py), refused(hs.node, r.node), 'install-non-finite: it REFUSED by name and wrote nothing, against a literal', {
          exit: 1,
          stdout: '',
          stderr: 'error: <HOME>/.cursor/mcp.json has a number at mcpServers.other.huge that JSON cannot carry (Infinity); refusing to touch it\n',
          fileByteIdentical: true,
          backups: [],
        }),
      );
    }

    // ---- #118: the parse error is CPython's sentence on BOTH sides now (the cli.mjs ruling retired)
    {
      const id = 'install-broken-json';
      const hs = homes(id);
      const text = '{ "mcpServers": { broken\n';
      seedBoth(hs, text);
      const r = both(id, hs, ['--install', 'cursor']);
      const refused = (h, out) => ({
        exit: out.exit,
        stdout: dec(out.stdout),
        stderr: mask(dec(out.stderr), h),
        fileByteIdentical: readFileSync(config(h), 'utf8') === text,
        backups: backupsIn(h),
      });
      cases.push(
        ...literalCases(refused(hs.py, r.py), refused(hs.node, r.node), "install-broken-json: CPython's message, line and column, from both, against a literal", {
          exit: 1,
          stdout: '',
          stderr:
            'error: <HOME>/.cursor/mcp.json is not valid JSON, so this refuses to touch it: Expecting property name enclosed in double quotes (line 1, column 19)\n',
          fileByteIdentical: true,
          backups: [],
        }),
      );
    }

    // ---- #136: a symlinked host file is written THROUGH; the link stays a link
    if (process.platform === 'win32') {
      notes.push('install-symlink: NOT MEASURED HERE — symlinks need a privilege on Windows; the property is held by each runtime’s own suite where it can make one');
    } else {
      const id = 'install-symlink';
      const hs = homes(id);
      const original = '{"mcpServers": {}}\n';
      const target = (h) => join(h, 'dotfiles', 'cursor.json');
      for (const h of Object.values(hs)) {
        mkdirSync(join(h, 'dotfiles'));
        writeFileSync(target(h), original, 'utf8');
        symlinkSync(target(h), config(h));
      }
      const r = both(id, hs, ['--install', 'cursor']);
      cases.push({
        name: 'install-symlink: the dotfiles target, byte for byte, with the ruled entry masked',
        kind: 'bytes',
        expected: maskedDoc(hs.py),
        actual: maskedDoc(hs.node),
      });
      const through = (h, exit) => {
        const copies = backupsIn(h);
        return {
          exit,
          stillALink: lstatSync(config(h)).isSymbolicLink(),
          targetHasTheEntry: 'bantamkit' in JSON.parse(readFileSync(target(h), 'utf8')).mcpServers,
          noDetachedFileLeftBeside: !readdirSync(join(h, '.cursor')).some((n) => n.endsWith('.bantamkit-tmp')),
          backups: copies.map(dated),
          backupIsARegularFileHoldingTheOriginal:
            copies.length === 1 && !lstatSync(join(h, '.cursor', copies[0])).isSymbolicLink() && readFileSync(join(h, '.cursor', copies[0]), 'utf8') === original,
        };
      };
      cases.push(
        ...literalCases(through(hs.py, r.py.exit), through(hs.node, r.node.exit), 'install-symlink: written through, the link kept, against a literal', {
          exit: 0,
          stillALink: true,
          targetHasTheEntry: true,
          noDetachedFileLeftBeside: true,
          backups: ['mcp.json.backup-<DATE>'],
          backupIsARegularFileHoldingTheOriginal: true,
        }),
      );
    }

    // ---- #138: two writes on one day, two backups; the first still holds the original
    {
      const id = 'install-twice-same-day';
      const hs = homes(id);
      const original = '{"mcpServers": {"mine": {"command": "ORIGINAL"}}}\n';
      seedBoth(hs, original);
      both(`${id}/first`, hs, ['--install', 'cursor']);
      const afterFirst = {};
      for (const side of ['py', 'node']) {
        // The user's same-day edit from the issue: the entry now differs, so `--force` writes.
        const doc = JSON.parse(readFileSync(config(hs[side]), 'utf8'));
        doc.mcpServers.bantamkit.args.push('--k', '4');
        writeFileSync(config(hs[side]), JSON.stringify(doc), 'utf8');
        afterFirst[side] = readFileSync(config(hs[side]), 'utf8');
      }
      const r = both(`${id}/second`, hs, ['--install', 'cursor', '--force']);
      const maskStdout = (out, h) =>
        mask(eitherForm(dec(out.stdout)), h)
          .split('\n')
          .filter((line) => !line.startsWith('  command: '))
          .join('\n');
      cases.push({
        name: 'install-twice-same-day: the second report, with the ruled command line removed',
        kind: 'bytes',
        expected: maskStdout(r.py, hs.py),
        actual: maskStdout(r.node, hs.node),
      });
      const kept = (side, exit) => {
        const h = hs[side];
        const copies = backupsIn(h);
        const read = (name) => readFileSync(join(h, '.cursor', name), 'utf8');
        return {
          exit,
          backups: copies.map(dated),
          firstBackupStillHoldsTheOriginal: copies.length > 0 && read(copies[0]) === original,
          secondBackupHoldsTheFileBeforeTheSecondWrite: copies.length > 1 && read(copies[1]) === afterFirst[side],
          reportNamesTheSecondBackup: mask(dec(r[side].stdout), h).includes('  backup : <HOME>/.cursor/mcp.json.backup-') && /\.backup-\d{4}-\d{2}-\d{2}\.1\n/.test(dec(r[side].stdout)),
        };
      };
      cases.push(
        ...literalCases(kept('py', r.py.exit), kept('node', r.node.exit), 'install-twice-same-day: the earlier backup was never overwritten, against a literal', {
          exit: 0,
          backups: ['mcp.json.backup-<DATE>', 'mcp.json.backup-<DATE>.1'],
          firstBackupStillHoldsTheOriginal: true,
          secondBackupHoldsTheFileBeforeTheSecondWrite: true,
          reportNamesTheSecondBackup: true,
        }),
      );
    }
  }

  notes.push(
    `${scenarios.length} matched installs built under ${root}; every origin path is shared by the two halves, so every sentence is compared with its path in it`,
  );
  notes.push(
    "the machine's OWN install is not read by any case here, deliberately: the harness does " +
      'not install its two sides alike, so a live `build_identity` comparison of these three ' +
      'fields compares environments and not code — see the header, and `wire`’s own note',
  );
  notes.push(`the incident sentence (the port): ${JSON.stringify(nodeAnswers['local-file-gone'].condition?.sentence ?? null)}`);
  notes.push(
    `shapes answered — reference ${JSON.stringify(
      Object.fromEntries(scenarios.map((s) => [s.id, pyAnswers[s.id].refused ? 'REFUSED' : pyAnswers[s.id].shape])),
    )}`,
  );
  notes.push(
    `shapes answered — port      ${JSON.stringify(
      Object.fromEntries(scenarios.map((s) => [s.id, nodeAnswers[s.id].refused ? 'REFUSED' : nodeAnswers[s.id].shape])),
    )}`,
  );

  // #316 J103-A5: an entry an older release wrote from a virtual environment.
  {
    const older = olderVenvEntryCases(ctx, join(ctx.scratch, 'install-older-venv'));
    cases.push(...older.cases);
    notes.push(...older.notes);
  }

  // J97-1 (#316 G9 prep): the user paths no case above compared, and the pinned divergences.
  {
    const j97 = await j97Suite(ctx, 'install');
    cases.push(...j97.cases);
    notes.push(...j97.notes);
  }
  return { cases, notes };
}

/**
 * #316 J103-A5: `--install cursor` over an entry an OLDER RELEASE wrote for the same launcher.
 *
 * Until J97-L the Python package, run as `python -m bantamkit.mcpserver` from a virtual
 * environment, recorded the base interpreter the venv's `python` links to (`Path(sys.executable)
 * .resolve()`, since #88), which cannot import bantamkit. A plain `--install` from the same venv
 * then refused that entry ("different settings ... --force"). It is replaced now, with one line
 * saying so; which commands an older release wrote is each runtime's own (`olderCommands`, an
 * adapter row: the running interpreter without flags or with `-P` alone, the console script beside it
 * and the venv's base interpreter on Python, none on Node, whose `npx -y bantamkit-mcp`
 * of v0.29-v0.33 had other args). The decision is generated, so an entry that is NOT an older
 * release's, here another interpreter, is refused by both with one sentence.
 * The scratch venv has the package itself, so what it records is the form with `-E -P`.
 *
 * A REAL scratch venv (`-m venv --without-pip` from the harness interpreter's base, its
 * site-packages reached through a `.pth`), a scratch HOME per run; never a real host config.
 */
function olderVenvEntryCases(ctx, root) {
  const notes = [];
  const base = spawnSync(ctx.python, ['-c', 'import sys, sysconfig; print(sys._base_executable); print(sysconfig.get_paths()["purelib"])'], { encoding: 'utf8' });
  const [basePython, deps] = base.stdout.trim().split(/\r?\n/);
  const venv = join(root, 'venv');
  const made = spawnSync(basePython, ['-m', 'venv', '--without-pip', venv], { encoding: 'utf8', timeout: 120_000 });
  if (made.status !== 0) throw new Error(`install: could not make a scratch venv: ${made.stderr}`);
  const python = join(venv, 'bin', 'python');
  const site = spawnSync(python, ['-c', 'import sysconfig; print(sysconfig.get_paths()["purelib"])'], { encoding: 'utf8' }).stdout.trim();
  writeFileSync(join(site, 'zz-deps.pth'), `${deps}\n${join(ctx.repoRoot, 'runtime-py', 'src')}\n`);
  const real = spawnSync(python, ['-c', 'import os, sys; print(os.path.realpath(sys.executable))'], { encoding: 'utf8' }).stdout.trim();
  const cliJs = join(ctx.runtimeTs, 'dist', 'cli.js');
  const run = (side, home) => {
    const env = { PATH: '/usr/bin:/bin', HOME: home, USERPROFILE: home, PYTHONPATH: join(ctx.repoRoot, 'runtime-py', 'src'), PYTHONDONTWRITEBYTECODE: '1', LANG: 'en_US.UTF-8' };
    const [exe, argv] = side === 'py' ? [python, ['-B', '-m', 'bantamkit.mcpserver']] : [process.execPath, [cliJs]];
    const r = spawnSync(exe, [...argv, '--install', 'cursor'], { cwd: home, env, encoding: 'utf8', timeout: 120_000 });
    return { exit: r.status, stdout: r.stdout, stderr: r.stderr };
  };
  const seeded = (command) => `${JSON.stringify({ mcpServers: { bantamkit: { command, args: ['-m', 'bantamkit.mcpserver'] } } })}\n`;
  const observe = (label, side, command) => {
    const home = join(root, label, side);
    mkdirSync(join(home, '.cursor'), { recursive: true });
    const file = join(home, '.cursor', 'mcp.json');
    writeFileSync(file, seeded(command));
    const r = run(side, home);
    const mask = (t) => t.split(home).join('<H>').split(real).join('<BASE>').split(venv).join('<VENV>')
      .split(`${process.execPath} ${cliJs}`).join('<NODE-CMD>').split(JSON.stringify(process.execPath).slice(1, -1)).join('<NODE>')
      .split(JSON.stringify(cliJs).slice(1, -1)).join('<CLI>').replace(/\d{4}-\d{2}-\d{2}/g, '<DATE>');
    return { exit: r.exit, stdout: mask(r.stdout), stderr: mask(r.stderr), file: mask(readFileSync(file, 'utf8')), unchanged: readFileSync(file, 'utf8') === seeded(command) };
  };
  const pyOlder = observe('older', 'py', real);
  const pyOther = observe('other', 'py', '/usr/bin/python3');
  const nodeOther = observe('other', 'node', '/usr/bin/python3');
  const seams = spawnSync(process.execPath, ['--input-type=module', '-e', `import(${JSON.stringify(pathToFileURL(join(ctx.runtimeTs, 'dist', 'hostinstallseams.js')).href)}).then((m) => process.stdout.write(JSON.stringify(m.olderCommands())))`], { encoding: 'utf8' });
  const pyOlderCommands = spawnSync(python, ['-B', '-c', 'import json; from bantamkit import hostinstall as h; print(json.dumps(h._older_commands()))'], { encoding: 'utf8', env: { PATH: '/usr/bin:/bin', PYTHONPATH: join(ctx.repoRoot, 'runtime-py', 'src') } });
  // Where the base interpreter has bantamkit itself, the entry that names it works: it is nobody's
  // stale entry, and is refused as any other.
  const found = "import importlib.util, sys; sys.exit(0 if importlib.util.find_spec('bantamkit') else 3)";
  const baseHasIt = spawnSync(real, ['-E', '-P', '-B', '-c', found], { env: { HOME: root } }).status === 0;
  notes.push(`older venv entry: a real scratch venv at ${venv} whose python resolves to ${real}, which ${baseHasIt ? 'can' : 'cannot'} import bantamkit`);
  const refusal = (r) => r.stderr.split('\n').filter((l) => !l.startsWith('  proposed:')).join('\n');
  return {
    notes,
    cases: [
      {
        name: baseHasIt
          ? 'install: the entry naming a base interpreter that has bantamkit is refused without --force (the reference, a real venv)'
          : 'install: an entry an older Python release wrote from this venv is replaced without --force (the reference, a real venv)',
        kind: 'json',
        expected: baseHasIt ? {
          exit: 1,
          stderr:
            'error: cursor already has a bantamkit entry with different settings\n  file    : <H>/.cursor/mcp.json\n' +
            '  current : {"args": ["-m", "bantamkit.mcpserver"], "command": "<BASE>"}\n' +
            '  proposed: {"args": ["-E", "-P", "-m", "bantamkit.mcpserver"], "command": "<VENV>/bin/python"}\n' +
            '  re-run with --force to replace it\n',
          stdout: '',
          file: seeded('<BASE>'),
        } : {
          exit: 0,
          stderr: '',
          stdout:
            'installed bantamkit into cursor\n  file   : <H>/.cursor/mcp.json\n  key    : mcpServers\n' +
            '  command: <VENV>/bin/python -E -P -m bantamkit.mcpserver\n' +
            '  upgrade: replaced the entry an older bantamkit wrote here, which ran <BASE> -m bantamkit.mcpserver\n' +
            '  backup : <H>/.cursor/mcp.json.backup-<DATE>\n',
          file: `${JSON.stringify({ mcpServers: { bantamkit: { command: '<VENV>/bin/python', args: ['-E', '-P', '-m', 'bantamkit.mcpserver'] } } }, null, 2)}\n`,
        },
        actual: { exit: pyOlder.exit, stderr: pyOlder.stderr, stdout: pyOlder.stdout, file: pyOlder.file },
      },
      {
        name: 'install: the commands an older release of each runtime wrote for this launcher, against this file',
        kind: 'json',
        expected: { python: [['<VENV>/bin/python', ['-m', 'bantamkit.mcpserver']], ['<VENV>/bin/python', ['-P', '-m', 'bantamkit.mcpserver']], ['<VENV>/bin/bantamkit-mcp', []], ...(baseHasIt ? [] : [['<BASE>', ['-m', 'bantamkit.mcpserver']]])], node: [] },
        actual: {
          python: JSON.parse(pyOlderCommands.stdout || 'null')?.map(([c, a]) => [c === real ? '<BASE>' : c.replace(venv, '<VENV>'), a]) ?? pyOlderCommands.stderr,
          node: JSON.parse(seams.stdout || 'null') ?? seams.stderr,
        },
      },
      {
        name: 'install: an entry naming another interpreter is still refused, the file untouched',
        kind: 'json',
        expected: { exit: pyOther.exit, stdout: pyOther.stdout, refusal: refusal(pyOther), unchanged: pyOther.unchanged },
        actual: { exit: nodeOther.exit, stdout: nodeOther.stdout, refusal: refusal(nodeOther), unchanged: nodeOther.unchanged },
      },
      {
        name: 'install: an entry naming another interpreter is still refused — the bit, against this file',
        kind: 'json',
        expected: { python: { exit: 1, unchanged: true }, node: { exit: 1, unchanged: true } },
        actual: { python: { exit: pyOther.exit, unchanged: pyOther.unchanged }, node: { exit: nodeOther.exit, unchanged: nodeOther.unchanged } },
      },
    ],
  };
}
