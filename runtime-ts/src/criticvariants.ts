/**
 * The rubric variants of `criticreplay` (§6.2): what one `--rubric LABEL=SPEC` names, judged first
 * by its text alone and then resolved to the rubric it stands for.
 *
 * #316 J105-PT63: written once here and compiled to Python by crabpot
 * (`runtime-py/src/bantamkit/_generated/criticvariants.py`). A rubric is read by the pack's YAML
 * reader (`contractdoc.parseAssetDocument`): YAML outside its subset is refused with the line. It
 * becomes the `Rubric` of `critique.ts`, whose other values than `threshold` are the file's own,
 * unchecked. The fields of `RubricVariant` are spelled as Python's.
 */
import { parseAssetDocument } from './contractdoc.js';
import { pyInt, pyItem, pyStrJoin } from './contractseams.js';
import { applyPoint, loadManifest, PerturbationError, sha256Text } from './criticpoints.js';
import { gitShow, pyIn, pyRefusal, pyWindowsShape } from './criticseams.js';
import { Rubric } from './critique.js';
import { pyIsFile, pyJoin, pyReadText } from './memory/pyfs.js';
import { cmpCodepoint, pyRepr } from './pysem.js';

/**
 * One `--rubric` value resolved. `ref` is the whole spec, so that a row can be handed back to
 * `parseRubricArg` (RB-P17). `sha256` is of the rubric FILE's bytes and blank for a `derive:` form,
 * which has no file; `derive_manifest_sha256` is of the manifest such a form points through, its one
 * mutable segment: it cannot stop a substitution, it makes one detectable.
 */
export class RubricVariant {
  readonly label: string;
  readonly spec: string;
  readonly ref: string;
  readonly rubric: Rubric;
  readonly sha256: string;
  readonly derive_manifest_sha256: string;

  constructor(
    label: string,
    spec: string,
    ref: string,
    rubric: Rubric,
    sha256: string,
    deriveManifestSha256 = '',
  ) {
    this.label = label;
    this.spec = spec;
    this.ref = ref;
    this.rubric = rubric;
    this.sha256 = sha256;
    this.derive_manifest_sha256 = deriveManifestSha256;
  }

  /**
   * The sha of the template the critic reads. Two files with one `prompt` under different framing
   * have two values of `sha256` and one of this: it says whether two runs judged with one rubric.
   */
  get template_sha256(): string {
    return sha256Text(this.rubric.prompt);
  }
}

// ---- what a `--rubric` value says on its face ----

/** `text.split(":", limit)`: at most `limit` cuts, the remainder kept whole. */
function splitColons(text: string, limit: number): string[] {
  const pieces = text.split(':');
  if (pieces.length <= limit + 1) return pieces;
  return [...pieces.slice(0, limit), pieces.slice(limit).join(':')];
}

/** `arg` cut at its first `=`: the label and the spec, null when it has no `=`. */
function cutLabel(arg: string): [string, string | null] {
  const pieces = arg.split('=');
  return [pieces[0]!, pieces.length === 1 ? null : pieces.slice(1).join('=')];
}

/** Whether `spec` is `git:<ref>:<path>` with neither segment empty. */
function isGitSpec(spec: string): boolean {
  const parts = splitColons(spec, 2);
  return parts.length === 3 && parts[0] === 'git' && parts[1] !== '' && parts[2] !== '';
}

/** Whether git could read the ref of `git:<ref>:<path>`, or its path, as an option. */
function hasGitOption(spec: string): boolean {
  return splitColons(spec, 2)
    .slice(1)
    .some((part) => part.startsWith('-'));
}

function gitOptionRefusal(spec: string): string {
  return `--rubric git spec wants a ref and a path that do not begin with '-', got ${pyRepr(spec)}`;
}

const DRIVE_ABSOLUTE_HEAD = /^[A-Za-z]:[\\/]/;

/**
 * Why `path` cannot name a file in THIS repository, or null. A rule of the string alone: nothing is
 * resolved or opened. Both flavours of path are asked on every host, because the path may come from
 * another machine: `\\server\share\m.yaml` is relative to POSIX, `/private/tmp/m.yaml` to Windows.
 * A Windows root without a drive (`\Users\x`) names a machine too; `C:foo` is relative everywhere.
 */
function notRepoRelative(path: string): string | null {
  if (path.startsWith('~')) return 'a `~` names a home directory, which is not this repository';
  const [root, climbs] = pyWindowsShape(path);
  if (path.startsWith('/') || root !== '') return 'an absolute path names a machine, not a repository';
  if (path.split('/').includes('..') || climbs) return 'a `..` segment leaves the repository';
  return null;
}

function deriveManifestRefusal(manifest: string, problem: string): string {
  return (
    '--rubric derive spec wants a repo-relative manifest path, got ' +
    `${pyRepr(manifest)} — ${problem}. A derived variant has no file of its own, so ` +
    'the only thing that makes its recorded ref resolvable is that every ' +
    'segment of it names something a second reader can obtain from this ' +
    'repository. An absolute path names this machine, and RB-P17 is the ' +
    'problem of a record that points at one.'
  );
}

/**
 * What is malformed about one `--rubric` value ON ITS FACE, or null. The answer is a function of the
 * typed string and of nothing else (RB-P32: no path, no file, no `git`), which is what entitles the
 * command line to report it as a usage error: this argv can never work on any machine.
 */
export function rubricArgShapeProblem(arg: string): string | null {
  const [label, spec] = cutLabel(arg);
  if (label === '' || spec === null || spec === '') return `--rubric wants LABEL=SPEC, got ${pyRepr(arg)}`;
  if (spec.startsWith('git:') && !isGitSpec(spec)) {
    return `--rubric git spec wants git:<ref>:<path>, got ${pyRepr(spec)}`;
  }
  if (spec.startsWith('git:') && hasGitOption(spec)) return gitOptionRefusal(spec);
  return spec.startsWith('derive:') ? deriveShapeProblem(spec) : null;
}

/** The same for `derive:<manifest-path>:<rule-id>:git:<ref>:<path>`. */
function deriveShapeProblem(spec: string): string | null {
  // Asked before the split, which would take a drive letter's colon for the grammar's own and refuse
  // the base in place of the path. The form stays unrepresentable; the refusal names its defect.
  const head = spec.slice('derive:'.length);
  if (DRIVE_ABSOLUTE_HEAD.test(head)) {
    const offender = splitColons(head, 2).slice(0, 2).join(':');
    const drive = notRepoRelative(offender);
    if (drive !== null) return deriveManifestRefusal(offender, drive);
  }
  const parts = splitColons(spec, 3);
  if (parts.length < 4 || parts.slice(1).includes('')) {
    return `--rubric derive spec wants derive:<manifest-path>:<rule-id>:git:<ref>:<path>, got ${pyRepr(spec)}`;
  }
  const manifest = parts[1]!;
  const problem = notRepoRelative(manifest);
  if (problem !== null) return deriveManifestRefusal(manifest, problem);
  const base = parts[3]!;
  if (!base.startsWith('git:')) {
    return (
      `--rubric derive spec wants a git: base, got ${pyRepr(base)} — a derived variant ` +
      'has no file of its own, so the only thing that makes its recorded ref ' +
      'resolvable is that every segment of it is immutable. A working-tree path ' +
      'is not, and unlike the path form there is no file left to hash as a ' +
      'fallback. This is also what makes a derive-of-a-derive unrepresentable, ' +
      'so the load order can never cycle.'
    );
  }
  if (!isGitSpec(base)) return `--rubric derive spec wants git:<ref>:<path> as its base, got ${pyRepr(base)}`;
  if (hasGitOption(base)) return gitOptionRefusal(base);
  return null;
}

/**
 * What is malformed about a SET of `--rubric` values on its face, or null: a label is the text left
 * of the first `=`, so two that collide do so on every machine, before any `git` runs.
 */
export function rubricLabelCollisionProblem(specs: readonly string[]): string | null {
  const labels = specs.map((spec) => cutLabel(spec)[0]);
  const repeated = new Set(labels.filter((label, at) => labels.indexOf(label) !== at));
  if (repeated.size === 0) return null;
  const named = [...repeated].sort(cmpCodepoint).map((label) => pyRepr(label));
  return (
    `--rubric label ${named.join(', ')} given more than once; ` +
    'every per-label table (templates, dropped, the rubric cache, the summary) is ' +
    'keyed on the label, so two --rubric values sharing one would both be replayed ' +
    'with whichever rubric was built last. Give each --rubric a distinct LABEL=.'
  );
}

// ---- the rubric it stands for ----

/**
 * `LABEL=SPEC`, where SPEC is a path, `git:<ref>:<path>`, or
 * `derive:<manifest-path>:<rule-id>:git:<ref>:<path>`: a rule of a manifest applied to a committed
 * rubric, every segment of which a reader who has only this repository and one row can obtain. The
 * base comes last because it alone may hold a `:`.
 */
export function parseRubricArg(arg: string): RubricVariant {
  const problem = rubricArgShapeProblem(arg);
  if (problem !== null) throw new PerturbationError(problem);
  const [label, given] = cutLabel(arg);
  const spec = given!;
  if (spec.startsWith('derive:')) {
    const [rubric, manifestSha256] = deriveRubric(spec);
    return new RubricVariant(label, spec, spec, rubric, '', manifestSha256);
  }
  const raw = spec.startsWith('git:') ? readGit(spec) : readRubricFile(spec);
  return new RubricVariant(label, spec, spec, parseRubric(raw, spec), sha256Text(raw));
}

function readRubricFile(spec: string): string {
  const file = pyJoin(spec);
  if (!pyIsFile(file)) throw new PerturbationError(`rubric not found: ${spec}`);
  return pyReadText(file);
}

/** The text of `git:<ref>:<path>`. */
function readGit(spec: string): string {
  const [text, failure] = gitShow(spec.slice('git:'.length));
  if (text === null) throw new PerturbationError(`cannot read ${spec}: ${failure}`);
  return text;
}

/** A well-formed `derive:` spec as its rubric and the sha of the manifest it was read through. */
function deriveRubric(spec: string): [Rubric, string] {
  const parts = splitColons(spec, 3);
  const manifestPath = parts[1]!;
  const ruleId = parts[2]!;
  const baseSpec = parts[3]!;
  const manifest = loadManifest(manifestPath);
  const point = manifest.points.find((candidate) => candidate.id === ruleId);
  if (point === undefined) {
    const ids = manifest.points.map((candidate) => candidate.id);
    throw new PerturbationError(
      `rule ${pyRepr(ruleId)} is not a point in ${manifestPath}: have ${pyStrJoin(', ', ids)}`,
    );
  }
  const base = parseRubric(readGit(baseSpec), baseSpec);
  if (typeof base.prompt !== 'string') {
    throw new PerturbationError(`${baseSpec} is not a rubric: its prompt is not text`);
  }
  const perturbed = applyPoint(point, base.prompt);
  if (perturbed === null) {
    throw new PerturbationError(
      `rule ${pyRepr(ruleId)} is inapplicable to ${baseSpec}: its anchor is absent from that ` +
        'template, so this spec names no variant. A rule that cannot fire would return ' +
        'the base rubric unchanged, and a variant silently equal to its own base is ' +
        "RB-P17's defect one level in — the record would name a perturbation that never " +
        'happened. (This is what `W1-trailing-newline` does against a base that already ' +
        "has no trailing newline: it is that rule's fixed point.)",
    );
  }
  return [new Rubric(base.name, base.threshold, perturbed, base.schema), manifest.sha256];
}

/** The rubric a YAML text holds; `where` names the text in a refusal. */
export function parseRubric(raw: string, where: string): Rubric {
  const data: unknown = parseAssetDocument(raw);
  const read: Rubric[] = [];
  const refusal = pyRefusal(() => {
    const name = pyItem(data, 'name');
    const threshold = pyInt(pyItem(data, 'threshold'));
    read.push(new Rubric(name as string, threshold, pyItem(data, 'prompt') as string, pyItem(data, 'schema')));
  });
  if (refusal !== null) throw new PerturbationError(`${where} is not a rubric: ${refusal}`);
  const rubric = read[0]!;
  const missing = ['{task}', '{output}'].filter((slot) => !pyIn(slot, rubric.prompt));
  if (missing.length > 0) {
    throw new PerturbationError(`${where} prompt missing placeholder(s): ${missing.join(', ')}`);
  }
  return rubric;
}
