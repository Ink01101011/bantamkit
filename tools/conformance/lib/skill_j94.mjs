/**
 * #316 G6 prep (J94-1): the skill modules' user paths no `skill*` suite reached, Python against
 * Node, before any of them is generated.
 *
 * WHY. G6 generates the Python of eleven skill modules from their TypeScript, and a two-runtime
 * differential is blind to a bug Node already has: once generated, Python inherits it. So these
 * specs diff the HAND-WRITTEN Python against the port on what a user's skill tree actually holds
 * (a skill dir that is a symlink, a broken one, a loop, a read-only target, non-ASCII and NUL in
 * names and frontmatter, Windows path text) and record what each call answers or RAISES, plus
 * every file left behind. `ref/skill_j94_ref.py` is the same loop on the reference side.
 *
 * ONE DIRECTORY PER SPEC, SHARED: the reference runs the spec in it, it is deleted, and the Node
 * half runs the spec in the same directory, so absolute paths are equal and nothing is masked.
 *
 * TWO KINDS OF SPEC (the J93-1 shape):
 *   - agree: the step answers and snapshots must be identical; `pin` holds, per step, a literal
 *     both sides must answer, so a change made to both sides at once still fails.
 *   - unruled: the sides differ today. The suite pushes a `ruling: UNRULED DIVERGENCE (J94-1)`
 *     case (required to differ: red the day they agree) and per-side literals (`py` / `nd`,
 *     red the day either side moves). Not ruled in docs/porting.md and not fixed: the
 *     orchestrator rules each one. (None is left: J94-2 applied the owner's rulings of
 *     2026-11-29 to all 25.)
 *   - ruled (J94-2): the owner ruled the port's answer the answer (docs/porting.md, G6 rulings
 *     2-4, Python as Node), and the GENERATED Python gives it: until the unit named in `until`
 *     (J94-3..J94-9) generates the module, the hand-written Python still differs. The suite
 *     pushes a `ruling:` case carrying the ruling (required to differ, so it goes red, STALE,
 *     the day generation lands) and the per-side literals, `nd` holding the ruled answer.
 *     THE FLIP, in the generating unit: delete the entry's `ruled`, `until` and `py`. An entry
 *     holding `nd` alone is an agreeing spec whose literal is `nd`, step for step and file for
 *     file, on BOTH sides.
 *   - `msgs` (beside `pin`): the sentence each raising step answers, on both sides (a `pin`
 *     names a raise by class alone). J94-2's ruling 1 holds its refusals with it.
 *
 * A raise is compared by class (the port's `Py` prefix and Node's `Error` dropped to a common
 * spelling only where `raisedAs` says so) and its message only in an `agree` spec.
 *
 * POSIX only: the specs plant symlinks and modes; the suites skip them on win32.
 */
import { chmodSync, lstatSync, mkdirSync, readFileSync, readdirSync, readlinkSync, rmSync, symlinkSync, writeFileSync } from 'node:fs';
import { dirname, isAbsolute, join } from 'node:path';
import { fileURLToPath, pathToFileURL } from 'node:url';
import { foldsCase } from './platform.mjs';

const REF = join(dirname(dirname(fileURLToPath(import.meta.url))), 'ref', 'skill_j94_ref.py');
export const UNRULED = 'UNRULED DIVERGENCE (J94-1): not ruled in docs/porting.md and not fixed; ';
/** The units that generate G6 (J94-1's split): a `ruled` pin names the one that makes it equal. */
export const J94_GENERATING_UNITS = ['J94-3', 'J94-4', 'J94-5', 'J94-6', 'J94-7', 'J94-8', 'J94-9'];

const b64 = (s) => Buffer.from(s, 'utf8').toString('base64');
const NOW = '2026-11-29T12:00:00.000Z';
const BODY = '## When to use\n\nWhen it applies.\n\n## Steps\n\n1. Do it (J1-1).\n';
const skill = (name, description = `Does ${name}. Use when asked.`, extra = '') =>
  `---\nname: ${name}\ndescription: ${description}\n${extra}---\n\n${BODY}`;

// ======================================================================================== specs

const SPECS = [];
const add = (suite, spec) => SPECS.push({ suite, ...spec });
const W = (path, text) => ({ fn: 'write', path, b64: b64(text) });
const WB = (path, bytes) => ({ fn: 'write', path, b64: Buffer.from(bytes).toString('base64') });
const L = (to, link) => ({ fn: 'symlink', to, link });
const MK = (path) => ({ fn: 'mkdir', path });
const CH = (path, mode) => ({ fn: 'chmod', path, mode });

// ---------------------------------------------------------------- skill-file: parse / validate
{
  const P = (name, text, extra = {}) => add('skill-file', { name: `parse/${name}`, calls: [{ fn: 'parse', text }], agree: true, ...extra });
  const V = (name, text, dirname, extra = {}) =>
    add('skill-file', { name: `validate/${name}`, calls: [{ fn: 'validate_text', text, dirname }], agree: true, ...extra });
  // non-ASCII, NUL, surrogates and control characters in a name and a description
  P('nul-escaped-in-description', '---\nname: a-b\ndescription: "x\\0y"\n---\n\n## Steps\n\n1. x\n');
  P('nul-raw-in-description', '---\nname: a-b\ndescription: x\u0000y\n---\n\n## Steps\n\n1. x\n');
  P('lone-surrogate-escape-in-description', '---\nname: a-b\ndescription: "x\\ud800y"\n---\n\n## Steps\n\n1. x\n');
  P('surrogate-pair-escape-in-description', '---\nname: a-b\ndescription: "x\\ud83d\\ude00y"\n---\n\n## Steps\n\n1. x\n');
  P('astral-escape-in-description', '---\nname: a-b\ndescription: "x\\U0001F600y"\n---\n\n## Steps\n\n1. x\n');
  P('lone-surrogate-raw-in-name', '---\nname: a\ud800b\ndescription: d\n---\n\n## Steps\n\n1. x\n');
  P('thai-name', '---\nname: ทดสอบ\ndescription: d\n---\n\n## Steps\n\n1. x\n');
  P('nel-in-description', '---\nname: a-b\ndescription: x\u0085y\n---\n\n## Steps\n\n1. x\n');
  P('ls-in-description', '---\nname: a-b\ndescription: x\u2028y\n---\n\n## Steps\n\n1. x\n');
  P('del-in-description', '---\nname: a-b\ndescription: x\u007fy\n---\n\n## Steps\n\n1. x\n');
  P('c1-control-in-description', '---\nname: a-b\ndescription: x\u0090y\n---\n\n## Steps\n\n1. x\n');
  P('bom-inside-frontmatter', '---\nname: a-b\ndescription: x\ufeffy\n---\n\n## Steps\n\n1. x\n');
  P('tab-indent-metadata', '---\nname: a-b\ndescription: d\nmetadata:\n\tbantamkit-x: y\n---\n\n## Steps\n\n1. x\n');
  P('duplicate-name-key', '---\nname: a-b\nname: c-d\ndescription: d\n---\n\n## Steps\n\n1. x\n');
  P('name-null', '---\nname: null\ndescription: d\n---\n');
  P('name-tilde', '---\nname: ~\ndescription: d\n---\n');
  P('description-int', '---\nname: a-b\ndescription: 12\n---\n');
  P('description-float', '---\nname: a-b\ndescription: 1.5\n---\n');
  P('description-bool-yes', '---\nname: a-b\ndescription: yes\n---\n');
  P('description-timestamp', '---\nname: a-b\ndescription: 2026-11-29 10:00:00\n---\n');
  P('metadata-empty-flow-mapping', '---\nname: a-b\ndescription: d\nmetadata: {}\n---\n\n## Steps\n\n1. x\n');
  P('metadata-flow-mapping', '---\nname: a-b\ndescription: d\nmetadata: {bantamkit-x: y}\n---\n\n## Steps\n\n1. x\n');
  P('metadata-empty-flow-sequence', '---\nname: a-b\ndescription: d\nmetadata: []\n---\n');
  P('metadata-scalar', '---\nname: a-b\ndescription: d\nmetadata: x\n---\n');
  P('metadata-int-key', '---\nname: a-b\ndescription: d\nmetadata:\n  1: x\n---\n');
  P('metadata-bool-key', '---\nname: a-b\ndescription: d\nmetadata:\n  yes: x\n---\n');
  P('metadata-null-key', '---\nname: a-b\ndescription: d\nmetadata:\n  ~: x\n---\n');
  P('top-level-int-key', '---\nname: a-b\ndescription: d\n7: x\n---\n');
  P('unknown-top-level-key', '---\nname: a-b\ndescription: d\nallowed-tools: Read\nlicense: MIT\n---\n');
  P('frontmatter-is-a-list', '---\n- a\n---\n');
  P('frontmatter-is-a-scalar', '---\njust text\n---\n');
  P('frontmatter-empty', '---\n---\n');
  P('frontmatter-only-comment', '---\n# c\n---\n');
  P('fence-with-trailing-space', '--- \nname: a-b\ndescription: d\n---\n');
  P('closing-fence-with-trailing-space', '---\nname: a-b\ndescription: d\n--- \nbody\n');
  P('closing-fence-dots', '---\nname: a-b\ndescription: d\n...\nbody\n');
  P('cr-only-line-ends', '---\rname: a-b\rdescription: d\r---\r\rbody\r');
  P('crlf-inside-quoted', '---\r\nname: a-b\r\ndescription: "a\r\n  b"\r\n---\r\n');
  P('single-quoted-escape', "---\nname: a-b\ndescription: 'it''s'\n---\n");
  P('double-quoted-line-folding', '---\nname: a-b\ndescription: "a\n\n  b"\n---\n');
  P('plain-multiline', '---\nname: a-b\ndescription: a\n  b\n  c\n---\n');
  P('block-literal-keep', '---\nname: a-b\ndescription: |+\n  a\n\n---\n');
  P('block-folded-strip', '---\nname: a-b\ndescription: >-\n  a\n  b\n---\n');
  P('block-indent-indicator', '---\nname: a-b\ndescription: |2\n   a\n---\n');
  P('anchor', '---\nname: &n a-b\ndescription: d\n---\n');
  P('alias', '---\nname: &n a-b\ndescription: *n\n---\n');
  P('tag-str', '---\nname: !!str a-b\ndescription: d\n---\n');
  P('directive', '%YAML 1.1\n---\nname: a-b\n---\n');
  P('colon-in-plain-description', '---\nname: a-b\ndescription: Use when: x\n---\n');
  P('hash-in-plain-description', '---\nname: a-b\ndescription: a #b\n---\n');
  P('description-empty', '---\nname: a-b\ndescription:\n---\n');
  P('body-only-whitespace', '---\nname: a-b\ndescription: d\n---\n \t\n');
  P('no-newline-after-closing-fence', '---\nname: a-b\ndescription: d\n---');
  P('three-fences', '---\nname: a-b\ndescription: d\n---\nx\n---\ny\n');
  P('huge-int-metadata', '---\nname: a-b\ndescription: d\nmetadata:\n  n: 123456789012345678901234567890\n---\n');
  P('octal-like-metadata', '---\nname: a-b\ndescription: d\nmetadata:\n  n: 0o17\n  m: 017\n  h: 0x1F\n  e: 1e3\n  i: .inf\n  z: -.NaN\n---\n');
  P('sexagesimal-metadata', '---\nname: a-b\ndescription: d\nmetadata:\n  n: 1:30\n---\n');
  // J94-2 (ruling 1, Node as Python): what else PyYAML refuses, past J94-1's examples, and the
  // break shapes it reads on (both sides agree on each)
  P('ps-in-description', '---\nname: a-b\ndescription: x\u2029y\n---\n\n## Steps\n\n1. x\n');
  P('cr-in-description', '---\nname: a-b\ndescription: x\ry\n---\n\n## Steps\n\n1. x\n');
  P('unit-separator-in-description', '---\nname: a-b\ndescription: x\u001fy\n---\n\n## Steps\n\n1. x\n');
  P('fffe-in-description', '---\nname: a-b\ndescription: x\ufffey\n---\n\n## Steps\n\n1. x\n');
  P('nul-in-a-comment', '---\nname: a-b\ndescription: d # x\u0000y\n---\n\n## Steps\n\n1. x\n');
  P('top-level-yes-key', '---\nname: a-b\ndescription: d\nyes: x\n---\n\n## Steps\n\n1. x\n');
  P('top-level-null-key', '---\nname: a-b\ndescription: d\nnull: x\n---\n\n## Steps\n\n1. x\n');
  P('metadata-float-key', '---\nname: a-b\ndescription: d\nmetadata:\n  bantamkit-x: y\n  1.5: x\n---\n\n## Steps\n\n1. x\n');
  P('metadata-off-key', '---\nname: a-b\ndescription: d\nmetadata:\n  Off: x\n---\n\n## Steps\n\n1. x\n');
  P('metadata-int-key-and-no-name', '---\ndescription: d\nmetadata:\n  1: x\n---\n\n## Steps\n\n1. x\n');
  P('ls-then-a-key-after-a-comment', '---\nname: a-b\ndescription: d # c\u2028license: x\n---\n\n## Steps\n\n1. x\n');
  P('ls-in-double-quotes', '---\nname: a-b\ndescription: "x\u2028y"\n---\n\n## Steps\n\n1. x\n');
  P('ls-before-a-document-marker-in-quotes', '---\nname: a-b\ndescription: "x\u2028--- y"\n---\n\n## Steps\n\n1. x\n');
  P('nel-in-a-block-scalar-onto-column-0', '---\nname: a-b\ndescription: |\n  x\u0085y\n---\n\n## Steps\n\n1. x\n');
  P('ps-in-a-nested-value-onto-column-0', '---\nname: a-b\ndescription: d\nmetadata:\n  k: x\u2029y\n---\n\n## Steps\n\n1. x\n');
  // J94-4 (#316 G6): one case of each of J94-2's five frontmatter divergences, which the owner
  // ruled 2026-11-30 Python as Node (no PyYAML emulation): equal since skillfile is generated.
  // (a) a YAML 1.1 break PyYAML folds in a quoted scalar; (b) a line under an empty-valued key
  // the codec does not take; (c) a `__proto__` metadata key; (d) a text key the codec cannot lex;
  // (e) an invalid date key (a raw ValueError on the hand-written reference).
  P('j94-2a-cr-in-double-quotes', '---\nname: a-b\ndescription: "x\ry"\n---\n\n## Steps\n\n1. x\n');
  P('j94-2b-metadata-line-the-codec-does-not-take', '---\nname: a-b\ndescription: d\nmetadata:\n  ...\n---\n\n## Steps\n\n1. x\n');
  P('j94-2c-proto-metadata-key', '---\nname: a-b\ndescription: d\nmetadata:\n  bantamkit-a: z\n  __proto__: x\n---\n\n## Steps\n\n1. x\n');
  P('j94-2d-octal-text-metadata-key', '---\nname: a-b\ndescription: d\nmetadata:\n  0o17: x\n---\n\n## Steps\n\n1. x\n');
  P('j94-2e-invalid-date-metadata-key', '---\nname: a-b\ndescription: d\nmetadata:\n  2026-02-30: x\n---\n\n## Steps\n\n1. x\n');
  // validate over the same shapes a user writes by hand
  V('thai-name-dir-matches', '---\nname: ทดสอบ\ndescription: d\n---\n\n## Steps\n\n1. x\n', 'ทดสอบ');
  V('nfd-name-vs-nfc-dir', '---\nname: cafe\u0301\ndescription: d\n---\n\n## Steps\n\n1. x\n', 'caf\u00e9');
  V('name-with-nul', '---\nname: "a\\0b"\ndescription: d\n---\n\n## Steps\n\n1. x\n', 'a');
  V('description-with-angle-brackets', '---\nname: a-b\ndescription: use <x> here\n---\n\n## Steps\n\n1. x\n', 'a-b');
  V('description-astral-1024-code-points-plus-surrogate', `---\nname: a-b\ndescription: "${'x'.repeat(1023)}\\ud800"\n---\n\n## Steps\n\n1. x\n`, 'a-b');
  V('name-fullwidth-digits', '---\nname: a１\ndescription: d\n---\n\n## Steps\n\n1. x\n', 'a１');
  V('name-turkish-dotless', '---\nname: \u0131-b\ndescription: d\n---\n\n## Steps\n\n1. x\n', '\u0131-b');
  V('name-kelvin', '---\nname: \u212a-b\ndescription: d\n---\n\n## Steps\n\n1. x\n', '\u212a-b');
  V('steps-after-tab-heading', '---\nname: a-b\ndescription: d\n---\n\n##\tSteps\n\n1. x\n', 'a-b');
  V('steps-nbsp-body', '---\nname: a-b\ndescription: d\n---\n\n## Steps\n\n\u00a0\n', 'a-b');
  V('steps-ideographic-space-body', '---\nname: a-b\ndescription: d\n---\n\n## Steps\n\n\u3000\n', 'a-b');
  // render: a name or a value YAML would resolve to something else, and non-ASCII
  const R = (name, doc) => add('skill-file', { name: `render/${name}`, calls: [{ fn: 'render', doc }, { fn: 'parse', text: '@RENDERED@' }], agree: true, rendered: true });
  R('description-with-nul', { name: 'a-b', description: 'x\u0000y', metadata: {}, body: 'b' });
  R('description-with-lone-surrogate', { name: 'a-b', description: 'x\ud800y', metadata: {}, body: 'b' });
  R('description-with-nel', { name: 'a-b', description: 'x\u0085y', metadata: {}, body: 'b' });
  R('description-with-ls', { name: 'a-b', description: 'x\u2028y', metadata: {}, body: 'b' });
  R('description-with-bom', { name: 'a-b', description: '\ufeffx', metadata: {}, body: 'b' });
  R('description-with-tab-and-cr', { name: 'a-b', description: 'x\ty\rz', metadata: {}, body: 'b' });
  R('description-leading-space', { name: 'a-b', description: ' x', metadata: {}, body: 'b' });
  R('description-dash-space', { name: 'a-b', description: '- x', metadata: {}, body: 'b' });
  R('description-astral', { name: 'a-b', description: '😀 x', metadata: {}, body: 'b' });
  R('metadata-value-null-word', { name: 'a-b', description: 'd', metadata: { 'bantamkit-x': 'null', 'bantamkit-y': '~', 'bantamkit-z': '0o7' }, body: 'b' });
  R('metadata-key-needing-quotes', { name: 'a-b', description: 'd', metadata: { 'a: b': 'x', '#k': 'y', 'ไทย': 'z' }, body: 'b' });
  R('hash-reads-crlf-as-lf', { name: 'a-b', description: 'd', metadata: { 'bantamkit-sha256': 'x' }, body: 'b\r\nc' });
}

// ---------------------------------------------------------------- skill-file: directory writes
{
  const files = { 'SKILL.md': b64(skill('a-b')), 'references/evidence.md': b64('e\n') };
  const D = (name, calls, extra = {}) => add('skill-file', { name: `dir/${name}`, calls, agree: true, ...extra });
  D('write-over-an-existing-skill', [W('skills/a-b/SKILL.md', 'old\n'), { fn: 'write_dir', target: 'skills/a-b', files }]);
  D('write-where-a-file-stands', [W('skills/a-b', 'file\n'), { fn: 'write_dir', target: 'skills/a-b', files }]);
  D('write-where-a-symlink-to-a-dir-stands', [MK('elsewhere'), L('../elsewhere', 'skills/a-b'), { fn: 'write_dir', target: 'skills/a-b', files }]);
  D('write-where-a-broken-symlink-stands', [MK('skills'), L('nowhere', 'skills/a-b'), { fn: 'write_dir', target: 'skills/a-b', files }]);
  D('write-where-a-symlink-loop-stands', [MK('skills'), L('a-b', 'skills/a-b'), { fn: 'write_dir', target: 'skills/a-b', files }]);
  D('write-into-a-read-only-root', [MK('skills'), CH('skills', '555'), { fn: 'write_dir', target: 'skills/a-b', files }]);
  D('write-under-a-root-that-is-a-file', [W('skills', 'x'), { fn: 'write_dir', target: 'skills/a-b', files }]);
  D('write-with-a-thai-name', [{ fn: 'write_dir', target: 'skills/ทดสอบ', files }]);
  D('write-with-a-nul-in-the-name', [{ fn: 'write_dir', target: 'skills/a\u0000b', files }]);
  D('write-a-file-key-with-dot-dot', [{ fn: 'write_dir', target: 'skills/a-b', files: { ...files, '../escape.md': b64('x') } }]);
  D('write-a-file-key-absolute', [{ fn: 'write_dir', target: 'skills/a-b', files: { ...files, '@DIR@/abs.md': b64('x') } }]);
  D('replace-a-symlinked-skill', [MK('elsewhere/a-b'), W('elsewhere/a-b/SKILL.md', 'old\n'), MK('skills'), L('../elsewhere/a-b', 'skills/a-b'),
    { fn: 'replace_dir', target: 'skills/a-b', files, backups: 'backups', now: NOW }]);
  D('replace-a-broken-symlink', [MK('skills'), L('nowhere', 'skills/a-b'), { fn: 'replace_dir', target: 'skills/a-b', files, backups: 'backups', now: NOW }]);
  D('replace-with-a-read-only-backups-root', [W('skills/a-b/SKILL.md', 'old\n'), MK('backups'), CH('backups', '555'),
    { fn: 'replace_dir', target: 'skills/a-b', files, backups: 'backups', now: NOW }]);
  D('replace-in-a-read-only-root', [W('skills/a-b/SKILL.md', 'old\n'), CH('skills', '555'), { fn: 'replace_dir', target: 'skills/a-b', files, backups: 'backups', now: NOW }]);
  D('undo-with-no-backup', [{ fn: 'undo_dir', backups: 'backups', name: 'a-b', target: 'skills/a-b' }]);
  D('undo-with-a-backups-root-that-is-a-file', [W('backups', 'x'), { fn: 'undo_dir', backups: 'backups', name: 'a-b', target: 'skills/a-b' }]);
  D('undo-whose-backup-is-a-symlink', [MK('real/x'), MK('backups/a-b'), L('../../real', 'backups/a-b/20261129T120000.000Z'),
    { fn: 'undo_dir', backups: 'backups', name: 'a-b', target: 'skills/a-b' }]);
  D('read-state-symlink-loop', [MK('home/.bantamkit'), L('skills-state.json', 'home/.bantamkit/skills-state.json'), { fn: 'read_state', home: 'home' }]);
  D('read-state-a-directory', [MK('home/.bantamkit/skills-state.json'), { fn: 'read_state', home: 'home' }]);
  D('read-state-not-utf8', [WB('home/.bantamkit/skills-state.json', [0x7b, 0xff, 0x7d]), { fn: 'read_state', home: 'home' }]);
  D('read-state-bom', [W('home/.bantamkit/skills-state.json', '\ufeff{"version": 1, "skills": {}}'), { fn: 'read_state', home: 'home' }]);
  D('read-state-nan', [W('home/.bantamkit/skills-state.json', '{"version": 1, "skills": {"a": {"n": NaN}}}'), { fn: 'read_state', home: 'home' }]);
  D('read-state-big-int', [W('home/.bantamkit/skills-state.json', '{"version": 1, "skills": {"a": {"n": 12345678901234567890}}}'), { fn: 'read_state', home: 'home' }]);
  D('read-state-duplicate-keys', [W('home/.bantamkit/skills-state.json', '{"version": 1, "skills": {"a": {"n": 1}, "a": {"n": 2}}}'), { fn: 'read_state', home: 'home' }]);
  D('read-state-version-2', [W('home/.bantamkit/skills-state.json', '{"version": 2, "skills": {}}'), { fn: 'read_state', home: 'home' }]);
  D('read-state-version-1.0', [W('home/.bantamkit/skills-state.json', '{"version": 1.0, "skills": {}}'), { fn: 'read_state', home: 'home' }]);
  D('read-state-skills-a-list', [W('home/.bantamkit/skills-state.json', '{"version": 1, "skills": []}'), { fn: 'read_state', home: 'home' }]);
  D('read-state-proto-key', [W('home/.bantamkit/skills-state.json', '{"version": 1, "skills": {"__proto__": {"promoted": "x"}}}'), { fn: 'read_state', home: 'home' }]);
  D('write-state-number-shapes', [{ fn: 'write_state', home: 'home', state: { version: 1, skills: { a: { f: 1.5, z: 0, big: 9007199254740993, neg: -0.0, e: 1e21, s: 'ไทย\u2028' } } } }]);
  D('write-state-key-order', [{ fn: 'write_state', home: 'home', state: { version: 1, skills: { b: { z: 1, a: 2 }, a: {}, 'ä': {}, Z: {} } } }]);
  D('write-state-read-only-home', [MK('home/.bantamkit'), CH('home/.bantamkit', '555'), { fn: 'write_state', home: 'home', state: { version: 1, skills: {} } }]);
}

// ---------------------------------------------------------------- skill-layer: SkillStore roots
{
  const S = (name, calls, extra = {}) => add('skill-layer', { name: `store/${name}`, calls: [...calls, { fn: 'store', roots: ['skills'] }], agree: true, ...extra });
  S('symlinked-skill-dir', [W('elsewhere/a-b/SKILL.md', skill('a-b')), MK('skills'), L('../elsewhere/a-b', 'skills/a-b')]);
  S('broken-symlink', [W('skills/c-d/SKILL.md', skill('c-d')), L('nowhere', 'skills/a-b')]);
  S('symlink-loop-entry', [W('skills/c-d/SKILL.md', skill('c-d')), L('a-b', 'skills/a-b')]);
  S('skill-md-is-a-symlink', [W('elsewhere.md', skill('a-b')), MK('skills/a-b'), L('../../elsewhere.md', 'skills/a-b/SKILL.md')]);
  S('skill-md-is-a-broken-symlink', [MK('skills/a-b'), L('nowhere', 'skills/a-b/SKILL.md')]);
  S('skill-md-is-a-directory', [MK('skills/a-b/SKILL.md')]);
  S('skill-md-unreadable', [W('skills/a-b/SKILL.md', skill('a-b')), CH('skills/a-b/SKILL.md', '000')]);
  S('skill-dir-unsearchable', [W('skills/a-b/SKILL.md', skill('a-b')), CH('skills/a-b', '000')]);
  S('root-unreadable', [W('skills/a-b/SKILL.md', skill('a-b')), CH('skills', '311')]);
  S('root-unsearchable', [W('skills/a-b/SKILL.md', skill('a-b')), CH('skills', '000')]);
  S('root-is-a-symlink-loop', [L('skills', 'skills')]);
  S('root-is-a-broken-symlink', [L('nowhere', 'skills')]);
  S('root-is-a-file', [W('skills', 'x')]);
  S('two-symlinks-to-one-skill', [W('elsewhere/a-b/SKILL.md', skill('a-b')), MK('skills'), L('../elsewhere/a-b', 'skills/a-b'), L('../elsewhere/a-b', 'skills/z-z')]);
  S('thai-and-nfd-dirs', [W('skills/ทดสอบ/SKILL.md', skill('ทดสอบ')), W('skills/cafe\u0301/SKILL.md', skill('cafe\u0301'))]);
  S('case-only-dir-mismatch', [W('skills/A-b/SKILL.md', skill('a-b'))]);
  S('not-utf8-skill', [WB('skills/a-b/SKILL.md', [...Buffer.from('---\nname: a-b\ndescription: d\xff\n---\n', 'latin1')])]);
  S('surrogate-bytes-skill', [WB('skills/a-b/SKILL.md', [...Buffer.from('---\nname: a-b\ndescription: d', 'utf8'), 0xed, 0xa0, 0x80, ...Buffer.from('\n---\n', 'utf8')])]);
  S('dir-names-sorting', [W('skills/b-b/SKILL.md', skill('b-b')), W('skills/a-a/SKILL.md', skill('a-a')), W('skills/\u00e9-a/SKILL.md', skill('\u00e9-a')), W('skills/z-z/SKILL.md', skill('z-z')), W('skills/\ud83d\ude00-a/SKILL.md', skill('x-x')), W('skills/\uff41-a/SKILL.md', skill('y-y'))]);
  S('temp-and-old-dirs-and-hidden', [W('skills/a-b.tmp-1-2/SKILL.md', skill('a-b')), W('skills/a-b.old-1-2/SKILL.md', skill('a-b')), W('skills/.h/SKILL.md', skill('h')), W('skills/a-b.tmp-x-2/SKILL.md', skill('a-b'))]);
  // J94-6: a set-aside name whose `<name>` holds a line terminator. Node's `[\s\S]+` (now the
  // `notASkillDir` tests) leaves all three out; the hand-written Python's `.+` stopped at the LF and
  // offered `a\nb.tmp-1-2` (a `skipped` line). Generated, Python leaves it out too; not ruled (J94-6
  // report).
  S('set-aside-names-with-line-terminators', [W('skills/a\nb.tmp-1-2/SKILL.md', skill('a-b')), W('skills/a\rb.old-1-2/SKILL.md', skill('a-b')), W('skills/a\u2028b.tmp-3-4/SKILL.md', skill('a-b')), W('skills/a\nb.tmp-1/SKILL.md', skill('a-b'))]);
  // J94-6: `SkillStore.fire` over the walk's own offer (#301, #302): the longest trigger, then the
  // name; a shown or promoted skill never fires; at most TRIGGERS_TOP phrases, two tokens or more.
  // No suite compared the choice across runtimes before (the trigger tests were per side).
  const T = (t) => `metadata:\n  bantamkit-triggers: "${t}"\n`;
  const F = (name, files, tokens, shown = []) =>
    add('skill-layer', { name: `fire/${name}`, calls: [...files, { fn: 'fire', roots: ['skills'], tokens, shown }], agree: true });
  const TRIO = [
    W('skills/a-b/SKILL.md', skill('a-b', undefined, T('run deploy|x y'))),
    W('skills/e-f/SKILL.md', skill('e-f', undefined, T('run deploy now'))),
    W('skills/c-d/SKILL.md', skill('c-d', undefined, T('solo|deploy now|run deploy now'))),
  ];
  F('longest-then-name', TRIO, ['zzz', 'run', 'deploy', 'now', 'zzz']);
  F('a-shown-skill-never-fires', TRIO, ['zzz', 'run', 'deploy', 'now', 'zzz'], ['c-d']);
  F('a-shorter-run-only', TRIO, ['x', 'y', 'deploy', 'now']);
  F('a-one-token-phrase-never-fires', TRIO, ['solo']);
  F('no-run-in-order', TRIO, ['now', 'deploy', 'run']);
  F('thai-and-astral-tokens', [W('skills/a-b/SKILL.md', skill('a-b', undefined, T('เปิด chrome|\u{20000} x')))], ['zzz', '\u{20000}', 'x']);
  F('the-sixth-phrase-is-not-read', [W('skills/a-b/SKILL.md', skill('a-b', undefined, T('p1 q|p2 q|p3 q|p4 q|p5 q|p6 q')))], ['p6', 'q']);
  F('a-promoted-skill-never-fires', [...TRIO, MK('home/.bantamkit'), W('home/.bantamkit/skills-state.json', '{"version": 1, "skills": {"c-d": {"promoted": "2026-11-01"}}}')], ['run', 'deploy', 'now']);
  // J94-6P: `fire` looks for a run only where its first token stands, in order, stops at the first
  // start whose run would pass the end, and skips a phrase that could not displace the best one.
  F('a-run-ending-the-prompt', TRIO, ['zzz', 'deploy', 'now']);
  F('a-first-token-seen-twice', TRIO, ['run', 'zzz', 'run', 'deploy', 'zz']);
  add('skill-layer', {
    name: 'fire/a-later-root-wins-a-tie-by-name',
    calls: [
      W('skills/x-y/SKILL.md', skill('x-y', undefined, T('run deploy'))),
      W('user/a-b/SKILL.md', skill('a-b', undefined, T('deploy now'))),
      { fn: 'fire', roots: ['skills', 'user'], tokens: ['run', 'deploy', 'now'], shown: [] },
    ],
    agree: true,
  });
  add('skill-layer', { name: 'roots/home-is-a-symlink-to-the-project', agree: true, calls: [MK('proj/.bantamkit/memory'), MK('proj/.bantamkit/skills'), L('proj', 'home'), { fn: 'skill_roots', store: 'proj/.bantamkit/memory', home: 'home' }] });
  // J94-6: `skill_roots` takes its paths as spelled on both sides (`raw`, below): until J94-6 the
  // Node half joined with `path.join`, which collapsed this `..` before `skillRoots` saw it, and
  // that was the whole of J94-1 item 14 (`skillRoots` keeps `..` as `skill_roots` does).
  add('skill-layer', { name: 'roots/store-path-with-dot-dot', agree: true, calls: [MK('proj/.bantamkit/memory'), { fn: 'skill_roots', store: 'proj/.bantamkit/x/../memory', home: 'home' }] });
  add('skill-layer', { name: 'roots/store-path-with-trailing-slash', agree: true, calls: [MK('proj/.bantamkit/memory'), { fn: 'skill_roots', store: 'proj/.bantamkit/memory/', home: 'home' }] });
}

// ---------------------------------------------------------------- skillaudit / skill-host roots
{
  const A = (name, calls) => add('skillaudit', { name: `audit/${name}`, calls: [...calls, { fn: 'audit_roots', roots: [['u', 'skills']] }], agree: true });
  A('symlinked-skill-dir', [W('elsewhere/a-b/SKILL.md', skill('a-b')), MK('skills'), L('../elsewhere/a-b', 'skills/a-b')]);
  A('broken-symlink', [W('skills/c-d/SKILL.md', skill('c-d')), L('nowhere', 'skills/a-b')]);
  A('symlink-loop-entry', [W('skills/c-d/SKILL.md', skill('c-d')), L('a-b', 'skills/a-b')]);
  A('skill-md-unreadable', [W('skills/a-b/SKILL.md', skill('a-b')), CH('skills/a-b/SKILL.md', '000')]);
  A('skill-dir-unsearchable', [W('skills/a-b/SKILL.md', skill('a-b')), CH('skills/a-b', '000')]);
  A('root-is-a-symlink', [W('elsewhere/a-b/SKILL.md', skill('a-b')), L('elsewhere', 'skills')]);
  A('root-is-a-broken-symlink', [L('nowhere', 'skills')]);
  A('root-is-a-symlink-loop', [L('skills', 'skills')]);
  A('root-is-a-file', [W('skills', 'x')]);
  A('root-missing', []);
  A('nested-skill-below-a-skill', [W('skills/a-b/SKILL.md', skill('a-b')), W('skills/a-b/inner/c-d/SKILL.md', skill('c-d'))]);
  A('thai-and-nfd-dirs', [W('skills/ทดสอบ/SKILL.md', skill('ทดสอบ')), W('skills/cafe\u0301/SKILL.md', skill('cafe\u0301'))]);
  A('lowercase-skill-md', [W('skills/a-b/skill.md', skill('a-b'))]);
  A('surrogate-bytes-skill', [WB('skills/a-b/SKILL.md', [...Buffer.from('---\nname: a-b\ndescription: d', 'utf8'), 0xed, 0xa0, 0x80, ...Buffer.from('\n---\n', 'utf8')])]);
  A('nul-in-description', [W('skills/a-b/SKILL.md', skill('a-b', 'x\u0000y'))]);
  A('dir-loop-through-parent', [W('skills/a-b/SKILL.md', skill('a-b')), L('..', 'skills/a-b/up')]);
  const K = (name, calls) => add('skill-host', { name: `known/${name}`, calls: [...calls, { fn: 'known_skills', roots: ['skills'] }], agree: true });
  K('symlinked-skill-dir', [W('elsewhere/a-b/SKILL.md', skill('a-b')), MK('skills'), L('../elsewhere/a-b', 'skills/a-b')]);
  K('broken-symlink-and-loop', [W('skills/c-d/SKILL.md', skill('c-d')), L('nowhere', 'skills/a-b'), L('x-y', 'skills/x-y')]);
  K('root-is-a-symlink', [W('elsewhere/a-b/SKILL.md', skill('a-b')), L('elsewhere', 'skills')]);
  K('root-unsearchable-dir', [W('skills/a-b/SKILL.md', skill('a-b')), W('skills/c-d/SKILL.md', skill('c-d')), CH('skills/a-b', '000')]);
  K('plugin-shape-with-symlinked-version', [W('skills/cache/m/p/1.0.0/skills/s/SKILL.md', skill('s')), L('1.0.0', 'skills/cache/m/p/latest')]);
  const O = (name, calls, cwd) => add('skillaudit', { name: `own-roots/${name}`, calls: [...calls, { fn: 'own_roots', home: 'home', cwd }], agree: true });
  O('cwd-is-the-home', [MK('home/.bantamkit/skills')], 'home');
  O('cwd-is-a-symlink-to-the-home', [MK('home/.bantamkit/skills'), L('home', 'link')], 'link');
  O('project-root-is-a-symlink-to-the-user-root', [MK('home/.bantamkit/skills'), MK('proj/.bantamkit'), L('../../home/.bantamkit/skills', 'proj/.bantamkit/skills')], 'proj');
  O('user-root-is-a-broken-symlink', [MK('home/.bantamkit'), L('nowhere', 'home/.bantamkit/skills')], 'proj');
  O('user-root-is-a-file', [W('home/.bantamkit/skills', 'x')], null);
  O('cwd-missing', [MK('home/.bantamkit/skills')], 'gone');
  O('cwd-with-dot-dot', [MK('home/.bantamkit/skills'), MK('proj/.bantamkit/skills')], 'proj/x/..');
}

// ---------------------------------------------------------------- skill-promote / skill-install
{
  const T = (name, calls) => add('skill-promote', { name: `tree-hash/${name}`, calls: [...calls, { fn: 'tree_hash', root: 'skills/a-b' }], agree: true });
  T('plain', [W('skills/a-b/SKILL.md', 'x'), W('skills/a-b/references/e.md', 'y')]);
  T('a-symlinked-file-inside', [W('skills/a-b/SKILL.md', 'x'), W('other.md', 'o'), L('../../other.md', 'skills/a-b/linked.md')]);
  T('a-broken-symlink-inside', [W('skills/a-b/SKILL.md', 'x'), L('nowhere', 'skills/a-b/broken.md')]);
  T('a-symlink-loop-inside', [W('skills/a-b/SKILL.md', 'x'), L('loop', 'skills/a-b/loop')]);
  T('a-dir-symlink-to-its-parent', [W('skills/a-b/SKILL.md', 'x'), L('..', 'skills/a-b/up')]);
  T('an-unreadable-file', [W('skills/a-b/SKILL.md', 'x'), W('skills/a-b/secret', 's'), CH('skills/a-b/secret', '000')]);
  T('the-root-missing', []);
  T('the-root-a-symlink', [W('elsewhere/SKILL.md', 'x'), MK('skills'), L('../elsewhere', 'skills/a-b')]);
  T('names-in-code-point-order', [W('skills/a-b/b', '1'), W('skills/a-b/a', '2'), W('skills/a-b/\u00e9', '3'), W('skills/a-b/Z', '4'), W('skills/a-b/\ud83d\ude00', '5'), W('skills/a-b/\uff41', '6'), W('skills/a-b/d/a', '7')]);
  const LP = (name, source) => add('skill-promote', { name: `link-path/${name}`, calls: [{ fn: 'link_path', source }], agree: true });
  LP('home-shape', '/h/.bantamkit/skills/a-b');
  LP('trailing-slash', '/h/.bantamkit/skills/a-b/');
  LP('dot-segment', '/h/./.bantamkit/skills/a-b');
  LP('double-slash', '/h//.bantamkit//skills/a-b');
  LP('dot-dot-segment', '/h/x/../.bantamkit/skills/a-b');
  LP('windows-drive-text', 'C:\\Users\\u\\.bantamkit\\skills\\a-b');
  LP('windows-unc-text', '\\\\srv\\share\\.bantamkit\\skills\\a-b');
  LP('relative-two-parts', 'skills/a-b');
  LP('absolute-two-parts', '/skills/a-b');
  LP('one-part', 'a-b');
  const installed = (name) => [W(`home/.bantamkit/skills/${name}/SKILL.md`, skill(name)),
    W('home/.bantamkit/skills-state.json', JSON.stringify({ version: 1, skills: { [name]: { installed_at: NOW, level: 'user' } } }))];
  const PR = (name, calls, extra = {}) => add('skill-promote', { name: `promote/${name}`, calls, agree: true, ...extra });
  PR('into-a-read-only-claude-skills', [...installed('a-b'), MK('home/.claude/skills'), CH('home/.claude/skills', '555'),
    { fn: 'promote', name: 'a-b', home: 'home', cwd: null, now: NOW, budget: 100000 }]);
  PR('where-a-broken-symlink-stands', [...installed('a-b'), MK('home/.claude/skills'), L('nowhere', 'home/.claude/skills/a-b'),
    { fn: 'promote', name: 'a-b', home: 'home', cwd: null, now: NOW, budget: 100000 }]);
  PR('where-claude-skills-is-a-file', [...installed('a-b'), W('home/.claude/skills', 'x'), { fn: 'promote', name: 'a-b', home: 'home', cwd: null, now: NOW, budget: 100000 }]);
  PR('a-skill-dir-that-is-a-symlink', [W('elsewhere/a-b/SKILL.md', skill('a-b')), MK('home/.bantamkit/skills'), L('../../../elsewhere/a-b', 'home/.bantamkit/skills/a-b'),
    W('home/.bantamkit/skills-state.json', JSON.stringify({ version: 1, skills: { 'a-b': { installed_at: NOW, level: 'user' } } })),
    { fn: 'promote', name: 'a-b', home: 'home', cwd: null, now: NOW, budget: 100000 }]);
  PR('a-name-with-a-slash', [...installed('a-b'), { fn: 'promote', name: '../a-b', home: 'home', cwd: null, now: NOW, budget: 100000 }]);
  PR('a-name-with-a-nul', [...installed('a-b'), { fn: 'promote', name: 'a\u0000b', home: 'home', cwd: null, now: NOW, budget: 100000 }]);
  PR('demote-a-foreign-symlink', [...installed('a-b'), MK('home/.claude/skills'), L('/tmp', 'home/.claude/skills/a-b'), { fn: 'demote', name: 'a-b', home: 'home' }]);
  const RD = (name, calls) => add('skill-install', { name: `remove-dir/${name}`, calls, agree: true });
  RD('a-symlinked-skill', [W('elsewhere/a-b/SKILL.md', 'x'), MK('skills'), L('../elsewhere/a-b', 'skills/a-b'), { fn: 'remove_dir', target: 'skills/a-b' }]);
  RD('a-read-only-skill', [W('skills/a-b/SKILL.md', 'x'), W('skills/a-b/references/e.md', 'e'), CH('skills/a-b/references', '555'), { fn: 'remove_dir', target: 'skills/a-b' }]);
  RD('in-a-read-only-root', [W('skills/a-b/SKILL.md', 'x'), CH('skills', '555'), { fn: 'remove_dir', target: 'skills/a-b' }]);
  RD('missing', [{ fn: 'remove_dir', target: 'skills/a-b' }]);
  const U = (name, calls) => add('skill-install', { name: `undo/${name}`, calls, agree: true });
  U('not-installed', [{ fn: 'si_undo', name: 'a-b', home: 'home' }]);
  U('name-with-dot-dot', [{ fn: 'si_undo', name: '../x', home: 'home' }]);
  U('name-with-nul', [{ fn: 'si_undo', name: 'a\u0000b', home: 'home' }]);
  U('name-thai', [...installed('ทดสอบ'), { fn: 'si_undo', name: 'ทดสอบ', home: 'home' }]);
  const NV = (name, calls) => add('skill-improve', { name: `new-version/${name}`, calls, agree: true });
  NV('over-a-symlinked-skill', [W('elsewhere/a-b/SKILL.md', skill('a-b')), MK('home/.bantamkit/skills'), L('../../../elsewhere/a-b', 'home/.bantamkit/skills/a-b'),
    W('home/.bantamkit/skills-state.json', JSON.stringify({ version: 1, skills: { 'a-b': { installed_at: NOW, level: 'user' } } })),
    { fn: 'new_version', name: 'a-b', text: skill('a-b', 'Does a-b better. Use when asked.'), home: 'home', now: NOW, kind: 'improve' }]);
  NV('in-a-read-only-skill', [...installed('a-b'), CH('home/.bantamkit/skills/a-b', '555'),
    { fn: 'new_version', name: 'a-b', text: skill('a-b', 'Does a-b better. Use when asked.'), home: 'home', now: NOW, kind: 'improve' }]);
  NV('text-with-a-lone-surrogate', [...installed('a-b'),
    { fn: 'new_version', name: 'a-b', text: skill('a-b', 'Does a-b \ud800. Use when asked.'), home: 'home', now: NOW, kind: 'improve' }]);
}

// ---------------------------------------------------------------- skill-miner: repo key
{
  const RK = (name, calls, root = 'repo') => add('skill-miner', { name: `repo-key/${name}`, calls: [...calls, { fn: 'repo_key', root }], agree: true });
  RK('plain', [W('repo/.git/HEAD', 'ref: x\n')]);
  RK('not-a-repo', [MK('repo')]);
  RK('root-is-a-symlink', [W('real/.git/HEAD', 'ref: x\n'), L('real', 'repo')]);
  RK('git-dir-is-a-symlink', [W('real-git/HEAD', 'ref: x\n'), MK('repo'), L('../real-git', 'repo/.git')]);
  RK('git-file-pointing-to-a-worktree', [W('main/.git/HEAD', 'ref: x\n'), W('main/.git/worktrees/w/commondir', '../..\n'), W('repo/.git', 'gitdir: ../main/.git/worktrees/w\n')]);
  RK('commondir-to-a-missing-dir', [W('main/.git/worktrees/w/HEAD', 'x'), W('main/.git/worktrees/w/commondir', '../../nowhere\n'), W('repo/.git', 'gitdir: ../main/.git/worktrees/w\n')]);
  RK('commondir-absolute-windows-text', [W('main/.git/worktrees/w/HEAD', 'x'), W('main/.git/worktrees/w/commondir', 'C:\\x\\.git\n'), W('repo/.git', 'gitdir: ../main/.git/worktrees/w\n')]);
  RK('commondir-with-crlf-and-bom', [W('main/.git/HEAD', 'x'), W('main/.git/worktrees/w/commondir', '\ufeff../..\r\n'), W('repo/.git', 'gitdir: ../main/.git/worktrees/w\n')]);
  RK('git-symlink-loop', [MK('repo'), L('.git', 'repo/.git')]);
  RK('from-a-subdirectory', [W('repo/.git/HEAD', 'x'), MK('repo/a/b')], 'repo/a/b');
}

// ---------------------------------------------------------------- Date formatting
{
  const I = (name, ms) => add('skill-install', { name: `iso/${name}`, calls: [{ fn: 'iso', ms }], agree: true });
  I('epoch', 0);
  I('one-ms-before-the-epoch', -1);
  I('a-fraction-of-a-ms', 1.5);
  I('year-999', -30641760000000);
  I('year-1-first-ms', -62135596800000);
  I('before-year-1', -62135596800001);
  I('year-9999-last-ms', 253402300799999);
  I('year-10000', 253402300800000);
  const B = (name, now) => add('skill-file', { name: `backup-stamp/${name}`, calls: [{ fn: 'backup_stamp', now }], agree: true });
  B('plain', NOW);
  B('no-fraction', '2026-11-29T12:00:00Z');
  B('one-digit-fraction', '2026-11-29T12:00:00.5Z');
  B('year-1', '0001-01-01T00:00:00Z');
  B('before-the-epoch', '1969-12-31T23:59:59.999Z');
  B('year-9999', '9999-12-31T23:59:59.999Z');
  B('lowercase-t-and-z', '2026-11-29t12:00:00.000z');
  B('offset-instead-of-z', '2026-11-29T12:00:00.000+00:00');
  B('leap-second', '2026-12-31T23:59:60.000Z');
  B('feb-30', '2026-02-30T00:00:00.000Z');
  B('fullwidth-digit', '２026-11-29T12:00:00.000Z');
}

// ---------------------------------------------------------------- case-insensitive APFS (macOS)
// The case directory exists as `real`; every call names it `REAL`. On a case-sensitive volume
// the name does not exist and the specs answer their missing-path answer on both sides.
{
  const C = (suite, name, calls) => add(suite, { name: `case/${name}`, calls, agree: true });
  C('skill-miner', 'repo-key-of-a-case-variant-root', [W('real/.git/HEAD', 'x'), { fn: 'repo_key', root: 'REAL' }]);
  // J94-8 (#316 G6, skillmine generated; NOT ruled, the J94-8 report lists it): the proposals
  // file's path is `path.join`'s, `..` and a leading `//` collapsed, where the hand-written
  // `pathlib` kept them; so a home spelled `<link>/../h` writes under the lexical `h`, not under
  // the link target's parent. The same move as J94-7's drafts log.
  const M8 = (name, calls) => add('skill-miner', { name: `paths/${name}`, calls, agree: true });
  M8('write-proposals-home-through-a-link-and-dot-dot', [MK('deep/d'), MK('h'), L('deep/d', 'lnk'), { fn: 'write_proposals', home: 'lnk/../h' }]);
  M8('proposals-path-of-a-home-with-dot-dot', [{ fn: 'proposals_path', home: '/x/../h' }]);
  M8('proposals-path-of-a-home-with-a-leading-double-slash', [{ fn: 'proposals_path', home: '//x//' }]);
  // J94-8 (NOT ruled, the J94-8 report lists it): the status line counts a skill promoted when its
  // `promoted` is anything but null, absent or false, `0` included; the hand-written Python's
  // `not in (None, False)` left `0` out (`0 == False`), so it printed 3 here where Node prints 4.
  const PROMOTED = { version: 1, skills: { a: { promoted: 0 }, b: { promoted: '' }, c: { promoted: [] }, d: { promoted: {} }, e: { promoted: false }, f: { promoted: null }, g: {} } };
  const MINED = { clusters: [], miner: { error: null, ms: 1 }, ts: '2026-11-01T00:00:00Z', version: 1 };
  M8('status-line-promoted-falsy-values', [
    W('home/.bantamkit/skills-state.json', JSON.stringify(PROMOTED)),
    W('home/.bantamkit/skill-proposals.json', JSON.stringify(MINED)),
    { fn: 'status_line', home: 'home' },
  ]);
  // J94-9 (#316 G6, skillreport and skillproposecore generated; NOT ruled, the J94-9 report lists
  // it): the audit record's and the hand-off file's paths are `path.join`'s, `..` and a leading
  // `//` collapsed, where the hand-written `pathlib` kept them; so a daily run under a home spelled
  // `<link>/../h` writes under the lexical `h`. The same move as J94-7's drafts log and J94-8's
  // proposals file.
  const M9 = (name, calls) => add('skill-host', { name: `paths/${name}`, calls, agree: true });
  M9('state-path-of-a-home-with-dot-dot', [{ fn: 'sr_state_path', home: '/x/../h' }]);
  M9('state-path-of-a-home-with-a-leading-double-slash', [{ fn: 'sr_state_path', home: '//x//' }]);
  M9('handoff-path-of-a-home-with-dot-dot', [{ fn: 'handoff_path', home: '/x/../h', cid: 'c1' }]);
  M9('handoff-path-of-a-home-with-a-leading-double-slash', [{ fn: 'handoff_path', home: '//x//', cid: 'c1' }]);
  M9('daily-home-through-a-link-and-dot-dot', [MK('deep/d'), MK('h/.bantamkit'), L('deep/d', 'lnk'), { fn: 'sr_daily', home: 'lnk/../h' }]);
  C('skill-host', 'known-skills-of-a-case-variant-root', [W('real/a-b/SKILL.md', skill('a-b')), { fn: 'known_skills', roots: ['REAL'] }]);
  // J94-5 (#316 G6, owner ruling 2026-11-29 item 25, paths: Python as Node): `gather` compares the
  // project root with the user root by `realpathSync.native`, which spells a folded name as the
  // filesystem does, so a cwd that is a case variant of the home adds no `project` root. The
  // hand-written Python (`os.path.realpath`, the spelling as given) listed it.
  C('skill-host', 'gather-cwd-a-case-variant-of-the-home', [W('home/.claude/skills/a-b/SKILL.md', skill('a-b')), { fn: 'gather', home: 'home', cwd: 'HOME' }]);
  C('skillaudit', 'audit-of-a-case-variant-root', [W('real/a-b/SKILL.md', skill('a-b')), { fn: 'audit_roots', roots: [['u', 'REAL']] }]);
  C('skillaudit', 'own-roots-cwd-a-case-variant-of-the-home', [MK('home/.bantamkit/skills'), { fn: 'own_roots', home: 'home', cwd: 'HOME' }]);
  C('skill-layer', 'store-of-a-case-variant-root', [W('real/a-b/SKILL.md', skill('a-b')), { fn: 'store', roots: ['REAL'] }]);
  C('skill-layer', 'skill-roots-home-a-case-variant-of-the-project', [MK('home/.bantamkit/memory'), MK('home/.bantamkit/skills'), { fn: 'skill_roots', store: 'home/.bantamkit/memory', home: 'HOME' }]);
  C('skill-promote', 'tree-hash-of-a-case-variant-root', [W('real/SKILL.md', 'x'), { fn: 'tree_hash', root: 'REAL' }]);
  C('skill-file', 'write-dir-over-a-case-variant', [W('skills/A-B/SKILL.md', 'old'), { fn: 'write_dir', target: 'skills/a-b', files: { 'SKILL.md': b64('new') } }]);
}

/**
 * The literals, per spec (`skill_j94.pins.json`, read off the hand-written runtimes at 5928e146 and
 * checked by eye): `{pin}` for an agreeing spec, the step answers both sides gave (a raise by
 * class and errno), with `msgs` where the sentence is held too; `{unruled, py, nd}` for a divergent
 * one, why it differs and each side's whole compared steps; `{ruled, until, py, nd}` for one the
 * owner ruled Python as Node (J94-2), `nd` the ruled answer; `{nd}` once its generating unit has
 * flipped it. `exact` is the literal on a case-sensitive disk, where the variant spelling names
 * nothing. A spec with no entry fails, so a new spec is pinned before it can pass.
 */
const PINS = JSON.parse(readFileSync(join(dirname(fileURLToPath(import.meta.url)), 'skill_j94.pins.json'), 'utf8'));
for (const s of SPECS) Object.assign(s, PINS[s.name] ?? { pin: '(unpinned)' });
for (const s of SPECS) {
  if (s.ruled !== undefined && !J94_GENERATING_UNITS.includes(s.until)) throw new Error(`j94 pin ${s.name}: ruled with no generating unit (until ${s.until})`);
  if (s.ruled === undefined && (s.until !== undefined || s.py !== undefined)) throw new Error(`j94 pin ${s.name}: half flipped (until/py left without ruled)`);
}

export const J94_SPECS = SPECS;

// ======================================================================================= the runs

const withDir = (v, dir) => JSON.parse(JSON.stringify(v).split('@DIR@').join(dir.replace(/\\/g, '\\\\').replace(/"/g, '\\"')));

function snapshot(root) {
  const out = {};
  const walk = (d) => {
    let names;
    try {
      names = readdirSync(d);
    } catch {
      return;
    }
    // the reference sorts by code point; JS's default sort is by UTF-16 unit
    names.sort((a, b) => {
      const x = [...a].map((c) => c.codePointAt(0));
      const y = [...b].map((c) => c.codePointAt(0));
      for (let i = 0; i < Math.min(x.length, y.length); i += 1) if (x[i] !== y[i]) return x[i] - y[i];
      return x.length - y.length;
    });
    for (const n of names) {
      const p = join(d, n);
      const rel = p.slice(root.length + 1);
      const st = lstatSync(p);
      if (st.isSymbolicLink()) out[rel] = `->${readlinkSync(p)}`;
      else if (st.isDirectory()) {
        out[rel] = '<dir>';
        walk(p);
      } else {
        try {
          out[rel] = readFileSync(p).toString('base64');
        } catch {
          out[rel] = '<unreadable>';
        }
      }
    }
  };
  walk(root);
  return out;
}

function restoreModes(root) {
  const walk = (d) => {
    let names;
    try {
      chmodSync(d, 0o755);
      names = readdirSync(d);
    } catch {
      return;
    }
    for (const n of names) {
      const p = join(d, n);
      try {
        if (lstatSync(p).isDirectory()) walk(p);
      } catch {
        /* gone */
      }
    }
  };
  walk(root);
}

/** A value as JSON, as the reference's `clean`: a non-finite number as `{float: repr}`. */
function clean(v) {
  if (typeof v === 'number' && !Number.isFinite(v)) return { float: Number.isNaN(v) ? 'nan' : v > 0 ? 'inf' : '-inf' };
  if (typeof v === 'bigint') return Number(v);
  if (Array.isArray(v)) return v.map(clean);
  if (v instanceof Set) return [...v].map(clean).sort();
  if (v instanceof Map) return Object.fromEntries([...v].map(([k, x]) => [String(k), clean(x)]));
  if (v !== null && typeof v === 'object') return Object.fromEntries(Object.entries(v).map(([k, x]) => [k, clean(x)]));
  return v === undefined ? null : v;
}

/** The raise as the reference names it: the port's `Py` prefix dropped, Node's own errors by code. */
function raised(e) {
  const cls = e?.constructor?.name ?? 'Error';
  const out = { raised: cls, msg: String(e?.message ?? e) };
  if (typeof e?.errno === 'string') out.errno = e.errno;
  else if (typeof e?.code === 'string' && /^E[A-Z]+$/.test(e.code)) out.errno = e.code;
  else if (typeof e?.errno === 'number' && cls === 'PyOSError') out.errno = ERRNO[e.errno] ?? String(e.errno);
  return out;
}
// the errno names a `PyOSError` carries as a number (macOS / Linux values that differ are both here)
const ERRNO = { 1: 'EPERM', 2: 'ENOENT', 13: 'EACCES', 17: 'EEXIST', 20: 'ENOTDIR', 21: 'EISDIR', 22: 'EINVAL', 39: 'ENOTEMPTY', 40: 'ELOOP', 62: 'ELOOP', 66: 'ENOTEMPTY' };

async function nodeSide(ctx) {
  const dist = pathToFileURL(join(ctx.runtimeTs, 'dist', '/'));
  const m = async (p) => import(new URL(p, dist));
  const [sf, sa, sh, si, sm, sp, sr, msk, pyyaml, spp] = await Promise.all(
    ['skillfile.js', 'skillaudit.js', 'skillhost.js', 'skillinstall.js', 'skillmine.js', 'skillpromote.js', 'skillreport.js', 'memory/skills.js', 'memory/pyyaml.js', 'skillpropose.js'].map(m),
  );
  const plain = (v) => {
    if (v === null || typeof v === 'string' || typeof v === 'boolean') return v;
    if (Array.isArray(v)) return v.map(plain);
    if (v instanceof pyyaml.PyScalar) return { py: v.pyType ?? v.type ?? 'scalar' };
    if (typeof v === 'number' || typeof v === 'bigint') return { py: 'int' };
    if (typeof v === 'object') return Object.fromEntries(Object.entries(v).map(([k, x]) => [k, plain(x)]));
    return { py: typeof v };
  };
  const docOut = (d) => ({ name: d.name, description: d.description, metadata: plain(d.metadata), body: d.body });
  const docIn = (o) => ({ name: o.name, description: o.description, metadata: { ...(o.metadata ?? {}) }, body: o.body ?? '' });
  return (root, c) => {
    const at = (p) => (p === null || p === undefined ? null : isAbsolute(p) ? p : join(root, p));
    // A path as spelled, `..` and all, as the reference's `str(root / p)` hands it over (J94-6).
    const raw = (p) => (p === null || p === undefined ? null : isAbsolute(p) ? p : `${root}/${p}`);
    const files = (o) => Object.fromEntries(Object.entries(o).map(([k, v]) => [k, Buffer.from(v, 'base64')]));
    switch (c.fn) {
      case 'write':
        mkdirSync(dirname(at(c.path)), { recursive: true });
        writeFileSync(at(c.path), Buffer.from(c.b64, 'base64'));
        return null;
      case 'mkdir':
        mkdirSync(at(c.path), { recursive: true });
        return null;
      case 'symlink':
        mkdirSync(dirname(at(c.link)), { recursive: true });
        symlinkSync(c.to, at(c.link));
        return null;
      case 'chmod':
        chmodSync(at(c.path), parseInt(c.mode, 8));
        return null;
      case 'parse':
        return docOut(sf.parseSkill(c.text));
      case 'validate_text':
        return sf.validate(sf.parseSkill(c.text), c.dirname ?? null);
      case 'validate':
        return sf.validate(docIn(c.doc), c.dirname ?? null);
      case 'render':
        return sf.render(docIn(c.doc));
      case 'hash':
        return sf.canonicalHash(c.text);
      case 'write_dir':
        return sf.writeDirAtomic(at(c.target), files(c.files)) ?? null;
      case 'replace_dir':
        return sf.replaceDirAtomic(at(c.target), files(c.files), at(c.backups), c.now);
      case 'undo_dir':
        return sf.undo(at(c.backups), c.name, at(c.target));
      case 'read_state':
        return sf.readState(at(c.home));
      case 'write_state':
        return sf.writeState(at(c.home), c.state) ?? null;
      case 'fire': {
        const store = new msk.SkillStore(c.roots.map(at), at(c.home ?? 'home'));
        store.candidates([]);
        const got = msk.SkillStore.fire(c.tokens, new Set(c.shown), store.offer());
        return got === null ? null : got.name;
      }
      case 'store': {
        const store = new msk.SkillStore(c.roots.map(at), at(c.home ?? 'home'));
        const skipped = [];
        const names = store.candidates(skipped).map((f) => f.name);
        return { names, skipped, count: store.count() };
      }
      case 'skill_roots':
        return msk.skillRoots(raw(c.store), raw(c.home));
      case 'audit_roots':
        return JSON.parse(sa.auditRoots(c.roots.map(([label, p]) => ({ label, path: at(p) })), { enabled: c.enabled ?? [], check: c.check ?? 'all' }).asJson());
      case 'known_skills':
        return [...sh.knownSkills(c.roots.map(at))].sort((a, b) => (a < b ? -1 : a > b ? 1 : 0));
      case 'gather':
        return new sh.ClaudeCodeAdapter().gather(at(c.home), at(c.cwd ?? null), Date.parse(NOW)).asDict();
      case 'own_roots':
        // J94-9: the cwd as spelled (`raw`), `..` and all, as the reference's `at` hands it over;
        // `path.join` here would collapse `proj/x/..` before the port could (item 15).
        return sr.ownRoots(at(c.home), raw(c.cwd ?? null));
      case 'tree_hash':
        return sp.treeHash(at(c.root));
      case 'link_path':
        return sp.linkPath(c.source);
      case 'repo_key':
        return sm.repoKey(at(c.root));
      case 'status_line':
        return sm.statusLine(at(c.home), false);
      case 'proposals_path':
        return sm.proposalsPath(c.home);
      case 'sr_state_path':
        return sr.statePath(c.home);
      case 'handoff_path':
        return spp.handoffPath(c.home, c.cid);
      case 'sr_daily':
        // The audit record's names under the LEXICAL `h` (Node's path.join), not the link's.
        sr.daily(raw(c.home), null, '2026-11-29T12:00:00Z');
        return readdirSync(join(root, 'h', '.bantamkit')).filter((n) => n.startsWith('skill-audit')).sort();
      case 'write_proposals':
        return sm.writeProposals(raw(c.home), { clusters: [], version: 1 });
      case 'remove_dir':
        return si.removeDir(at(c.target)) ?? null;
      case 'si_undo':
        return si.undo(c.name, at(c.home));
      case 'new_version':
        return si.newVersion(c.name, c.text, at(c.home), c.now, c.kind);
      case 'promote':
        return sp.promote(c.name, at(c.home), at(c.cwd ?? null), c.now, c.budget ?? null);
      case 'demote':
        return sp.demote(c.name, at(c.home));
      case 'iso':
        return si.iso(c.ms);
      case 'backup_stamp':
        return sf.backupStamp(c.now);
      default:
        throw new Error(`unknown j94 fn ${c.fn}`);
    }
  };
}

/** Run `specs` on both sides; answers `{ py, nd, dirs }`, one step list per spec per side. */
export async function j94Run(ctx, specs, label) {
  const dirs = specs.map((_, i) => join(ctx.scratch, `j94-${label}-${i}`));
  // a `render` spec parses what the render answered: two runs, the second fed by the first
  const prepared = specs.map((s, i) => s.calls.map((c) => withDir(c, dirs[i])));
  const cases = (calls) => specs.map((s, i) => ({ name: s.name, dir: dirs[i], env: { HOME: join(dirs[i], 'home'), ...(s.env ?? {}) }, calls: calls[i] }));
  let lastPid = null;
  const firstPass = (callsList) => {
    const answer = ctx.runPython(REF, { cases: cases(callsList) });
    lastPid = answer.pid;
    const py = answer.results.map((r) => r.steps);
    for (const d of dirs) {
      restoreModes(d);
      rmSync(d, { recursive: true, force: true });
    }
    return py;
  };
  let pyCalls = prepared;
  let py = firstPass(pyCalls);
  if (specs.some((s) => s.rendered)) {
    pyCalls = prepared.map((cs, i) => (specs[i].rendered ? cs.map((c) => (c.text === '@RENDERED@' ? { ...c, text: py[i][0].r.value ?? '' } : c)) : cs));
    py = firstPass(pyCalls);
  }
  const pyPid = lastPid;
  const run = await nodeSide(ctx);
  const nd = [];
  for (let i = 0; i < specs.length; i += 1) {
    mkdirSync(dirs[i], { recursive: true });
    const env = { HOME: join(dirs[i], 'home'), ...(specs[i].env ?? {}) };
    const saved = Object.fromEntries(Object.keys(env).map((k) => [k, process.env[k]]));
    for (const [k, v] of Object.entries(env)) {
      if (v === null) delete process.env[k];
      else process.env[k] = v;
    }
    const steps = [];
    try {
      for (const c0 of prepared[i]) {
        const c = specs[i].rendered && c0.text === '@RENDERED@' ? { ...c0, text: steps[0]?.r.value ?? '' } : c0;
        let r;
        try {
          const v = run(dirs[i], c);
          r = { value: JSON.parse(JSON.stringify(clean(v))) };
        } catch (e) {
          r = raised(e);
        }
        steps.push({ r, files: snapshot(dirs[i]) });
      }
    } finally {
      for (const [k, v] of Object.entries(saved)) {
        if (v === undefined) delete process.env[k];
        else process.env[k] = v;
      }
      restoreModes(dirs[i]);
      rmSync(dirs[i], { recursive: true, force: true });
    }
    nd.push(steps);
  }
  return { py, nd, dirs, pids: { py: pyPid, nd: process.pid } };
}

/**
 * One side's steps in the compared form: the directory written `<dir>`, the side's pid and counter in a
 * temp name written `<pid>-<n>`, object keys sorted (a returned record's key order is not observable; a
 * WRITTEN file's is, and files are compared as bytes), and an OS error as `{raised: 'OSError',
 * errno}`: CPython's and libuv's own sentences for one errno are not ours to pin. Any other raise
 * keeps its class (the port's `Py` prefix dropped) and message.
 */
function normal(steps, dir, pid) {
  const sortKeys = (v) => {
    if (Array.isArray(v)) return v.map(sortKeys);
    if (v !== null && typeof v === 'object') return Object.fromEntries(Object.keys(v).sort().map((k) => [k, sortKeys(v[k])]));
    return v;
  };
  const text = JSON.stringify(steps).split(dir).join('<dir>').split(`-${pid}-`).join('-<pid>-').replace(/-<pid>-\d+/g, '-<pid>-<n>');
  return JSON.parse(text).map((st) => {
    const r = st.r;
    let rr;
    if (!('raised' in r)) rr = { value: sortKeys(r.value) };
    else if (r.errno) rr = { raised: 'OSError', errno: r.errno };
    else rr = { raised: r.raised.replace(/^Py/, ''), msg: r.msg };
    return { r: rr, files: st.files };
  });
}
const brief = (st) => ('raised' in st.r ? `RAISE ${st.r.raised}${st.r.errno ? ` ${st.r.errno}` : ''}` : st.r.value);

/**
 * The cases a suite contributes: per `agree` spec one case over every step (answers and files)
 * plus, with `pin`, a literal of the step answers both sides must give; per `unruled` spec the
 * ruling case (required to differ) and a literal per side (`py`, `nd`).
 */
export function j94Cases(specs, run, prefix, folds = true) {
  const out = [];
  specs.forEach((spec, i) => {
    const s = folds || spec.exact === undefined ? spec : { ...spec, [spec.pin ? 'pin' : 'nd']: spec.exact };
    const P = normal(run.py[i], run.dirs[i], run.pids.py);
    const N = normal(run.nd[i], run.dirs[i], run.pids.nd);
    const name = `J94-1 ${prefix}/${s.name}`;
    // a literal names a raise by class (and errno) alone: CPython's and V8's own texts move
    // between releases (3.11 says `embedded null byte`, 3.12 `mkdir: embedded null character`)
    const lit = (steps) => steps.map((st) => ({ r: brief(st), files: st.files }));
    if (s.unruled || s.ruled) {
      const why = s.unruled ? UNRULED + s.unruled : `${s.ruled} (stale the day ${s.until} lands: flip it, see the header)`;
      out.push({ name: `${name}: ruling`, kind: 'json', expected: P, actual: N, ruling: why });
      out.push({ name: `${name}: python literal`, kind: 'json', expected: lit(s.py), actual: lit(P) });
      out.push({ name: `${name}: node literal`, kind: 'json', expected: lit(s.nd), actual: lit(N) });
      return;
    }
    out.push({ name, kind: 'json', expected: P, actual: N });
    if (s.pin) out.push({ name: `${name}: literal`, kind: 'json', expected: { python: s.pin, node: s.pin }, actual: { python: P.map(brief), node: N.map(brief) } });
    // a flipped ruled pin: both sides answer the ruled (`nd`) literal, step and files
    else if (s.nd) out.push({ name: `${name}: literal`, kind: 'json', expected: { python: lit(s.nd), node: lit(s.nd) }, actual: { python: lit(P), node: lit(N) } });
    if (s.msgs) {
      const msgs = (steps) => steps.map((st) => ('raised' in st.r ? st.r.msg ?? null : null));
      out.push({ name: `${name}: sentences`, kind: 'json', expected: { python: s.msgs, node: s.msgs }, actual: { python: msgs(P), node: msgs(N) } });
    }
  });
  return out;
}
export { normal as j94Normal, brief as j94Brief };

/** The specs one suite owns. */
export const j94For = (suite) => SPECS.filter((s) => s.suite === suite);
export const J94_NOW = NOW;
export { REF as J94_REF };

/**
 * What one owning suite adds: its specs run on both sides and turned into cases, and one note.
 * Withheld on win32 (symlinks and POSIX modes).
 */
export async function j94Suite(ctx, suite) {
  const specs = j94For(suite);
  if (process.platform === 'win32') return { cases: [], note: `J94-1: ${specs.length} G6 prep specs withheld on win32 (symlinks, POSIX modes)` };
  const run = await j94Run(ctx, specs, suite);
  const cases = j94Cases(specs, run, suite, foldsCase(ctx.scratch));
  const unruled = specs.filter((s) => s.unruled).length;
  const ruled = specs.filter((s) => s.ruled).length;
  return {
    cases,
    note:
      `J94-1 (#316 G6 prep): ${specs.length - unruled - ruled} agreeing specs, ${ruled} ruled Python-as-Node specs ` +
      `(J94-2: differ until their generating unit) and ${unruled} UNRULED DIVERGENCE specs (${cases.length} cases) over the user paths no other case reaches`,
  };
}
