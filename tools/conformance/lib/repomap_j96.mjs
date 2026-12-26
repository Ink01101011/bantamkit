/**
 * J96-3 (#316 G8): the repo map's calls at the edges of the walk and of the options, after
 * `repomap.py` became a shim over the module crabpot compiles from `repomap.ts`.
 *
 * The three-way sweep (the hand-written v0.40.0 module, the generated one, Node) agreed on
 * 17,700 seeded calls; these are the calls where the hand-written Python and Node already
 * answered differently at v0.40.0. The shim keeps Python's answer for each (`bantamkit/repomap.py`:
 * the `Path` join rebound over the generated `path_join`, the NUL checks, the option checks), and
 * nobody has ruled any of them. Each becomes a `ruling: UNRULED DIVERGENCE (J96-3)` case (STALE
 * the day the sides agree) and one literal per side (`repomap_j96.pins.json`), so either side
 * moving is red while they still differ. A Python `None` is spelled `null` on Node (`??` reads it
 * as the default there). The agreeing calls beside them are plain comparisons.
 *
 * J98-3: the owner ruled all 13 on 2026-12-10 (docs/porting.md, *G8 as it stands*). A ruled call
 * (`RULED`) is a plain comparison of the two sides and ONE literal (`pin`) both are held to, so a
 * change to both sides at once is still red. All 13 are landed; two differences J98-3 found that
 * no ruling named were pinned UNRULED as above until J103-A4 landed them (J102-A U2, U3).
 *
 * The tree: `real/a.py` (`alpha`, `Beta`), `real/sub/b.py` (uses both), `real/notdir` (a file),
 * `other/c.py`, `other/link -> ../real`, `top.py`. `BANTAMKIT_J96_RECORD=1` writes the pins.
 */
import { existsSync, mkdirSync, readFileSync, symlinkSync, writeFileSync } from 'node:fs';
import { dirname, join } from 'node:path';
import { fileURLToPath } from 'node:url';

const HERE = dirname(fileURLToPath(import.meta.url));
const PINS = join(HERE, 'repomap_j96.pins.json');
const REF = join(HERE, '..', 'ref', 'repomap_j96_ref.py');
const UNRULED = 'UNRULED DIVERGENCE (J96-3): not ruled in docs/porting.md and not fixed; the shim keeps the hand-written Python answer; ';

const NUL = 'a path holding a NUL: Node\'s fs throws and the port catches it (an empty walk, an unreadable file); CPython raises `ValueError` out of `repo_map`.';
const RULED_PATH =
  'RULED "Python" by the owner on 2026-12-10 (#316 G8, the repomap path calls; landed in J98-3): OS path semantics. Node joins with `pyJoin` ' +
  "(`PurePath`) instead of `path.join`, so a `..` reaches the OS (a link's target's parent) and an absolute `files` entry is read and labelled " +
  'as given, as Python does.';

const RULED_NUL =
  'RULED "Node" by the owner on 2026-12-10 (#316 G8, the repomap NUL calls; landed in J98-3): `repo_map` over a root holding a NUL ' +
  'answers an empty map, and a `files` entry holding one is counted unreadable; no `ValueError` escapes on Python.';

const RULED_NONE =
  'RULED "Node" by the owner on 2026-12-10 (#316 G8, the repomap `None` options; landed in J98-3): Python\'s `None` (JS `null`) for ' +
  '`budget`, `damping`, `iterations` or `per_file` is the default, and the answer reports the default.';

const RULED_FRACTION =
  'RULED "one refusal" by the owner on 2026-12-10 (#316 G8, the repomap non-integer calls; landed in J98-3): a finite `iterations` or ' +
  '`per_file` that is not an integer is refused on both runtimes with one sentence, `<name> must be an integer; got <value>` (a TypeError), ' +
  'where the rank would run or a file\'s definitions would be cut.';

const RULED_TRAILING_SEP =
  'RULED "Python" by the owner on 2026-12-11 (ruling Q10, J102-A U2; landed in J103-A4): a `files` entry ending in `/` is joined as `PurePath` joins it, ' +
  'the separator dropped, so `a.py/` stats `a.py` on both runtimes (its size under `unknown-language`); Node kept it until then (`ENOTDIR`, size 0).';

const RULED_WALK_NUL =
  'RULED "Node" by the owner on 2026-12-11 (ruling Q10, J102-A U3; landed in J103-A4): a direct `walk_sources` over a root holding a NUL answers an ' +
  'empty walk on both runtimes, as `repo_map` does under the G8 NUL ruling; CPython\'s `ValueError` escaped it until then.';

const RULED_M4 =
  'RULED "one refusal" by the driver of #316 J103-AY (J103-AR m4, a driver decision under the owner\'s 1.0.0 definition; the owner may overturn it): ' +
  'an option value that is not a number, a NaN or infinite `iterations`, a NaN `per_file` and a `damping` that leaves a rank non-finite are refused on both ' +
  'runtimes in one sentence (a TypeError) where v0.40.0\'s Python raised whatever operator first met the value; an integral float (`2.0`) is the whole count ' +
  'on both, because JavaScript has no `2.0` apart from `2`.';

/** Ruled calls: both sides compared, and both held to one literal (`pin`). */
export const RULED = {
  'root-through-a-link-then-dotdot': RULED_PATH,
  'walk-through-a-link-then-dotdot': RULED_PATH,
  'files-absolute-entry': RULED_PATH,
  'files-entry-through-a-link-then-dotdot': RULED_PATH,
  // J98-3: the same ruling one level deeper, and an absolute entry through a link and back up.
  'walk-through-a-link-into-a-subdir-then-dotdot-twice': RULED_PATH,
  'files-absolute-entry-through-a-link-then-dotdot': RULED_PATH,
  'root-holding-a-nul': RULED_NUL,
  'files-entry-holding-a-nul': RULED_NUL,
  'budget-null': RULED_NONE,
  'damping-null': RULED_NONE,
  'iterations-null': RULED_NONE,
  'per-file-null': RULED_NONE,
  'budget-null-empty-tree': RULED_NONE,
  'iterations-2.5': RULED_FRACTION,
  'per-file-1.5': RULED_FRACTION,
  // J98-X: the ruling's other edge, where it refuses nothing (no node to rank, no file to cut):
  // both still answer, alike, and report the value given; held to one literal too.
  'iterations-2.5-empty-tree': RULED_FRACTION,
  'per-file-1.5-nothing-to-cut': RULED_FRACTION,
  // J103-A4: J98-3's two unruled probes, landed (J102-A U2, U3; ruling Q10).
  'files-entry-with-a-trailing-slash': RULED_TRAILING_SEP,
  'walk-holding-a-nul': RULED_WALK_NUL,
  // J103-AY (J103-AR m4): A4's 80 ill-typed option calls, one of each kind.
  'budget-a-string': RULED_M4,
  'budget-a-string-empty-tree': RULED_M4,
  'damping-a-list': RULED_M4,
  'damping-nan': RULED_M4,
  'iterations-a-mapping': RULED_M4,
  'iterations-nan': RULED_M4,
  'iterations-2.0': RULED_M4,
  'per-file-a-string': RULED_M4,
  'per-file-nan': RULED_M4,
};

// J103-A4 (J102-A U2, U3): the two differences J98-3 found that no ruling named, pinned UNRULED
// until the owner accepted the planner's directions (ruling Q10, RULINGS-2026-12-11) and J103-A4
// landed them. None is left.
export const UNRULED_PROBES = {};
const AGREE = [
  'root-trailing-slash',
  'root-double-slash',
  'root-dotdot-plain',
  'root-dotdot-under-a-missing-dir',
  'root-a-link',
  'files-dot-and-double-slash',
  'files-plain-dotdot',
  'files-a-directory-and-under-a-file',
  'per-file-2.0',
  'iterations-negative',
  // (`iterations-2.5-empty-tree` and `per-file-1.5-nothing-to-cut`, J98-3, were here until J98-X
  // moved them to `RULED`, so each is held to a literal.)
];

function build(root) {
  mkdirSync(join(root, 'real', 'sub'), { recursive: true });
  mkdirSync(join(root, 'other'), { recursive: true });
  writeFileSync(join(root, 'real', 'a.py'), 'def alpha():\n  pass\nclass Beta:\n  pass\n');
  writeFileSync(join(root, 'real', 'sub', 'b.py'), 'x = alpha()\ny = Beta()\n');
  writeFileSync(join(root, 'real', 'notdir'), 'abc');
  writeFileSync(join(root, 'other', 'c.py'), 'def gamma():\n  alpha()\n');
  writeFileSync(join(root, 'top.py'), 'k = 1\n');
  symlinkSync('../real', join(root, 'other', 'link'));
}

function nodeProbes(rm, root) {
  const map = (r, o) => rm.repoMap(r, o);
  return {
    'root-through-a-link-then-dotdot': () => map(join(root, 'other', 'link') + '/..'),
    'walk-through-a-link-then-dotdot': () => rm.walkSources(join(root, 'other', 'link') + '/..'),
    'files-absolute-entry': () => map(join(root, 'real'), { files: [join(root, 'other', 'c.py'), 'a.py'] }),
    'files-entry-through-a-link-then-dotdot': () => map(join(root, 'other'), { files: ['link/../top.py', 'c.py'] }),
    'walk-through-a-link-into-a-subdir-then-dotdot-twice': () => rm.walkSources(join(root, 'other', 'link') + '/sub/../..'),
    'files-absolute-entry-through-a-link-then-dotdot': () => map(join(root, 'real'), { files: [`${root}/other/link/../top.py`, 'a.py'] }),
    // The omissions, whose `size` is where the two differ (the listing is the same).
    'files-entry-with-a-trailing-slash': () =>
      map(join(root, 'real'), { files: ['a.py/', 'a.py'] }).omissions.map((o) => [o.subject, o.count, o.size]),
    'root-holding-a-nul': () => map(`${root}/\u0000x`),
    'walk-holding-a-nul': () => rm.walkSources(`${root}/\u0000x`),
    'files-entry-holding-a-nul': () => map(join(root, 'real'), { files: ['a\u0000.py', 'a.py'] }),
    'budget-null': () => map(join(root, 'real'), { budget: null }),
    'damping-null': () => map(join(root, 'real'), { damping: null }),
    'iterations-null': () => map(join(root, 'real'), { iterations: null }),
    'per-file-null': () => map(join(root, 'real'), { perFile: null }),
    'iterations-2.5': () => map(join(root, 'real'), { iterations: 2.5 }),
    'per-file-1.5': () => map(join(root, 'real'), { perFile: 1.5 }),
    'budget-null-empty-tree': () => map(join(root, 'missing'), { budget: null }),
    'root-trailing-slash': () => map(`${root}/real/`),
    'root-double-slash': () => map(`${root}//real`),
    'root-dotdot-plain': () => map(join(root, 'real') + '/../other'),
    'root-dotdot-under-a-missing-dir': () => map(join(root, 'nope') + '/../real'),
    'root-a-link': () => map(join(root, 'other', 'link')),
    'files-dot-and-double-slash': () => map(join(root, 'real'), { files: ['./a.py', 'sub//b.py'] }),
    'files-plain-dotdot': () => map(join(root, 'real'), { files: ['../other/c.py', 'a.py'] }),
    'files-a-directory-and-under-a-file': () => map(join(root, 'real'), { files: ['sub', 'notdir/x.py', 'a.py'] }),
    'per-file-2.0': () => map(join(root, 'real'), { perFile: 2.0 }),
    'iterations-negative': () => map(join(root, 'real'), { iterations: -3 }),
    'iterations-2.5-empty-tree': () => map(join(root, 'missing'), { iterations: 2.5 }),
    'per-file-1.5-nothing-to-cut': () => map(join(root, 'other'), { perFile: 1.5 }),
    'budget-a-string': () => map(join(root, 'real'), { budget: '3' }),
    'budget-a-string-empty-tree': () => map(join(root, 'missing'), { budget: '3' }),
    'damping-a-list': () => map(join(root, 'real'), { damping: [] }),
    'damping-nan': () => map(join(root, 'real'), { damping: NaN }),
    'iterations-a-mapping': () => map(join(root, 'real'), { iterations: {} }),
    'iterations-nan': () => map(join(root, 'real'), { iterations: NaN }),
    'iterations-2.0': () => map(join(root, 'real'), { iterations: 2.0 }),
    'per-file-a-string': () => map(join(root, 'real'), { perFile: 'x' }),
    'per-file-nan': () => map(join(root, 'real'), { perFile: NaN }),
  };
}

function nodeAnswer(result, root) {
  const value = Array.isArray(result)
    ? result
    : {
        text: result.text,
        ranked: result.ranked.map((e) => [e.path, e.rankUnits]),
        nodes: result.nodes,
        budget: result.budget,
        damping: result.damping,
        iterations: result.iterations,
        perFile: result.perFile,
      };
  return JSON.parse(JSON.stringify(value).split(JSON.stringify(root).slice(1, -1)).join('<root>'));
}

/** The J96-3 cases. `rm` is the port's dist `repomap.js`. */
export function j96RepomapCases(ctx, rm) {
  if (process.platform === 'win32') return { cases: [], note: 'J96-3 repomap edges: skipped on Windows (a directory symlink)' };
  const root = join(ctx.scratch, 'rm-j96-3');
  build(root);
  const names = [...Object.keys(RULED), ...Object.keys(UNRULED_PROBES), ...AGREE];
  const py = ctx.runPython(REF, { root, probes: names }).out;
  const table = nodeProbes(rm, root);
  const node = {};
  for (const name of names) {
    try {
      node[name] = { ok: nodeAnswer(table[name](), root) };
    } catch (e) {
      node[name] = { raise: `${e?.name ?? 'Error'}: ${e?.message ?? e}` };
    }
  }
  const pins = existsSync(PINS) ? JSON.parse(readFileSync(PINS, 'utf8')) : {};
  const recording = Boolean(process.env.BANTAMKIT_J96_RECORD);
  const observed = {};
  const cases = [];
  for (const name of names) {
    const label = `J96-3 edges ${name}`;
    if (RULED[name] !== undefined) {
      cases.push({ name: `${label} (${RULED[name].slice(0, RULED[name].indexOf(' by the owner'))})`, kind: 'json', expected: py[name], actual: node[name] });
      observed[name] = { pin: JSON.stringify(node[name]) };
      for (const side of ['python', 'node']) {
        cases.push({
          name: `${label}: the ${side === 'python' ? 'reference' : 'port'} answers the ruled literal (J98-3)`,
          kind: 'string',
          expected: pins[name]?.pin ?? '<no pin recorded>',
          actual: JSON.stringify(side === 'python' ? py[name] : node[name]),
        });
      }
      continue;
    }
    if (UNRULED_PROBES[name] === undefined) {
      cases.push({ name: label, kind: 'json', expected: py[name], actual: node[name] });
      continue;
    }
    cases.push({ name: `ruling: ${label}`, kind: 'json', expected: py[name], actual: node[name], ruling: UNRULED + UNRULED_PROBES[name] });
    observed[name] = { python: JSON.stringify(py[name]), node: JSON.stringify(node[name]) };
    for (const side of ['python', 'node']) {
      cases.push({
        name: `${label}: the ${side === 'python' ? 'reference' : 'port'} answers as pinned (J96-3)`,
        kind: 'string',
        expected: pins[name]?.[side] ?? '<no pin recorded>',
        actual: observed[name][side],
      });
    }
  }
  if (recording) writeFileSync(PINS, `${JSON.stringify(observed, null, 1)}\n`);
  const note =
    `J96-3 repomap edges: ${names.length} calls, ${Object.keys(RULED).length} ruled (one literal each), ` +
    `${Object.keys(UNRULED_PROBES).length} UNRULED and pinned per side` +
    (recording ? ' (pins RECORDED, nothing compared)' : '');
  return { cases, note };
}
