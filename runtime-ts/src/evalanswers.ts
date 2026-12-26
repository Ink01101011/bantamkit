/**
 * The eval harness's answer checks (#316 J105-PT60, `evalrun.py`'s `check_expected_against_corpus`
 * and `check_question_against_prompt`): written once here and compiled to Python by crabpot. A
 * document task is refused when the answer it scores, or the row it asks about, was never read out
 * of its own corpus.
 */
import { pyBool, pyEq, pyGet, pyInt, pyItem, pyIter, pyStr } from './contractseams.js';
import { DocumentFixture } from './evaldocs.js';
import { pyIsDict, pyReprAny, pyRowDigits } from './evalseams.js';
import { EvalConfigError } from './evaltasks.js';
import { cmpCodepoint, pyRepr } from './pysem.js';

/** Only a label spelled `expected_<key>` is a claim about `scoring.expected`. */
export const ANSWER_CLAIM_PREFIX = 'expected_';
/** `unasked_<label>` declares a cell the prompt asks nothing about; the claim is checked too. */
export const QUESTION_EXEMPT_PREFIX = 'unasked_';

// Which bridge a scoring kind gets: a kind outside the three is refused, so none passes unchecked.
export const KEYED_SCORING_KINDS: readonly string[] = ['json_equal'];
export const UNKEYED_SCORING_KINDS: readonly string[] = ['contains'];
export const TRACE_SCORING_KINDS: readonly string[] = ['tool_trace'];

/**
 * A task scores an expected answer that its own corpus was never asked about. Raised before the
 * agent is built and left to ESCAPE `run_task`: an outcome row would leave the exit status 0.
 */
export class UncheckedAnswerError extends EvalConfigError {}

/**
 * A task resolves a corpus cell for the prompt's sake that its own prompt never names. A sibling of
 * `UncheckedAnswerError`, so a catch of one half does not pass on the other's refusal.
 */
export class UnaskedAnswerError extends EvalConfigError {}

/** `v or []`, as a list. */
function items(v: unknown): unknown[] {
  return pyBool(v) ? pyIter(v) : [];
}

/** `sorted(values)` of strings. */
function sorted(values: Iterable<string>): string[] {
  const out = [...values];
  out.sort(cmpCodepoint);
  return out;
}

/** The task's `document_setup:` entries that are mappings. */
function entriesOf(task: unknown): unknown[] {
  return items(pyGet(task, 'document_setup', null)).filter((entry) => pyIsDict(entry));
}

/** `entry.get("answers") or {}`: the address each label was declared with. */
function declaredOf(entry: unknown): unknown {
  const answers = pyGet(entry, 'answers', null);
  return pyBool(answers) ? answers : {};
}

/** `fixture.answers.items()`, in the order the labels were declared. */
function answersOf(fixture: DocumentFixture): [string, string][] {
  return pyIter(fixture.answers).map((label) => [label as string, pyItem(fixture.answers, label as string) as string]);
}

/**
 * `<key> -> {resolved value -> where it was read}`, over every entry of the task. Values are kept
 * per key, not overwritten, so two corpora that both answer one key are refused as ambiguous.
 */
export function answerClaims(task: unknown, fixtures: DocumentFixture[]): Map<string, Map<string, string>> {
  const entries = entriesOf(task);
  const claims = new Map<string, Map<string, string>>();
  for (let n = 0; n < entries.length && n < fixtures.length; n += 1) {
    const fixture = fixtures[n]!;
    const declared = declaredOf(entries[n]);
    for (const [label, value] of answersOf(fixture)) {
      if (!label.startsWith(ANSWER_CLAIM_PREFIX)) continue;
      const key = label.replace(ANSWER_CLAIM_PREFIX, '');
      const where = `${fixture.name} ${pyStr(pyGet(declared, label, label))}`;
      let held = claims.get(key);
      if (held === undefined) {
        held = new Map<string, string>();
        claims.set(key, held);
      }
      if (!held.has(value)) held.set(value, where);
    }
  }
  return claims;
}

/** `json_equal`: every scored key names a cell, and the cell holds what the key scores. */
export function checkKeyedExpected(name: unknown, expected: unknown, claims: Map<string, Map<string, string>>): void {
  if (!pyIsDict(expected) || !pyBool(expected)) {
    throw new UncheckedAnswerError(
      `task ${pyReprAny(name)}: json_equal scoring takes a non-empty mapping, got ` +
        `${pyReprAny(expected)}; there is nothing for a corpus answer to be keyed against`,
    );
  }
  for (const key of pyIter(expected)) {
    const text = pyStr(key);
    const found = claims.get(text);
    if (found === undefined || found.size === 0) {
      throw new UncheckedAnswerError(
        `task ${pyReprAny(name)}: scoring.expected[${pyReprAny(key)}] is scored, but no ` +
          `${ANSWER_CLAIM_PREFIX}${text} address reads it out of the corpus. The corpus ` +
          `answers this task declares are ${pyStr(sorted(claims.keys()))}.`,
      );
    }
    if (found.size > 1) {
      throw new UncheckedAnswerError(
        `task ${pyReprAny(name)}: ${ANSWER_CLAIM_PREFIX}${text} resolves to ${pyStr(sorted(found.keys()))} across ` +
          `${pyStr(sorted(found.values()))}; a keyed payload cannot say which corpus it meant`,
      );
    }
    const [value, where] = [...found][0]!;
    const scored = pyItem(expected, key as string);
    if (pyStr(scored) !== value) {
      throw new UncheckedAnswerError(
        `task ${pyReprAny(name)}: scoring.expected[${pyReprAny(key)}] is ${pyReprAny(scored)}, but the ` +
          `corpus holds ${pyRepr(value)} at ${where}`,
      );
    }
  }
}

/** `contains`: no keys exist, so the comparison is exact membership. */
export function checkUnkeyedExpected(name: unknown, expected: unknown, claims: Map<string, Map<string, string>>): void {
  if (!Array.isArray(expected) || expected.length === 0) {
    throw new UncheckedAnswerError(
      `task ${pyReprAny(name)}: contains scoring takes a non-empty list, got ${pyReprAny(expected)}; ` +
        `there is nothing for a corpus answer to be compared against`,
    );
  }
  const resolved = new Map<string, string>();
  for (const byValue of claims.values()) {
    for (const [value, where] of byValue) resolved.set(value, where);
  }
  for (const term of expected) {
    const text = pyStr(term);
    if (!resolved.has(text)) {
      throw new UncheckedAnswerError(
        `task ${pyReprAny(name)}: scoring.expected demands ${pyRepr(text)}, which no ` +
          `${ANSWER_CLAIM_PREFIX}* address reads out of this task's corpus. It holds ` +
          `${pyStr(sorted(resolved.keys()))} at ${pyStr(sorted(resolved.values()))}. \`contains\` has no keys, ` +
          `so the comparison is membership and it is exact: spell the term the way the ` +
          `cell does.`,
      );
    }
  }
}

/**
 * Refuse a document task whose `scoring.expected` was never read out of its own corpus. A task that
 * materialised no document has no corpus, and nothing is checked.
 */
export function checkExpectedAgainstCorpus(task: unknown, fixtures: DocumentFixture[]): void {
  if (!pyBool(fixtures)) return;
  const name = pyGet(task, 'name', null);
  const given = pyGet(task, 'scoring', null);
  const scoring = pyBool(given) ? given : {};
  const kind = pyGet(scoring, 'kind', null);
  const expected = pyGet(scoring, 'expected', null);
  const claims = answerClaims(task, fixtures);
  const bridged = [...KEYED_SCORING_KINDS, ...UNKEYED_SCORING_KINDS, ...TRACE_SCORING_KINDS];

  if (TRACE_SCORING_KINDS.some((known) => pyEq(kind, known))) {
    if (claims.size > 0) {
      throw new UncheckedAnswerError(
        `task ${pyReprAny(name)}: scoring kind ${pyReprAny(kind)} scores the tool trace and not an ` +
          `answer, so the corpus answer(s) ${pyStr(sorted(claims.keys()))} would be scored by nothing. ` +
          `Drop the ${pyRepr(ANSWER_CLAIM_PREFIX)} prefix from those labels, or score an answer.`,
      );
    }
    return;
  }
  if (!bridged.some((known) => pyEq(kind, known))) {
    throw new UncheckedAnswerError(
      `task ${pyReprAny(name)}: there is no bridge from a corpus answer to scoring kind ${pyReprAny(kind)}, ` +
        `so this task's expected answer cannot be checked against the document it came ` +
        `from. Bridged kinds are ` +
        `${pyStr(sorted(bridged))}.`,
    );
  }
  if (claims.size === 0) {
    throw new UncheckedAnswerError(
      `task ${pyReprAny(name)} declares document_setup: but no ${ANSWER_CLAIM_PREFIX}<key> answer ` +
        `address, so scoring.expected is a literal nothing checked against the corpus. ` +
        `Add answers: {${ANSWER_CLAIM_PREFIX}<key>: '<part>!<CELL>'} naming the cell the ` +
        `answer is read out of.`,
    );
  }
  if (KEYED_SCORING_KINDS.some((known) => pyEq(kind, known))) checkKeyedExpected(name, expected, claims);
  else checkUnkeyedExpected(name, expected, claims);
}

/** The shape a row identity takes in one corpus, and the range of them that corpus holds. */
export class RowIdentity {
  readonly where: string;
  readonly prefix: string;
  readonly width: number;
  readonly rows: number;

  constructor(where: string, prefix: string, width: number, rows: number) {
    this.where = where;
    this.prefix = prefix;
    this.width = width;
    this.rows = rows;
  }

  spelling(index: number): string {
    return this.prefix + String(index).padStart(this.width, '0');
  }

  holds(token: string): boolean {
    const index = pyInt(token.replace(this.prefix, ''));
    return 1 <= index && index <= this.rows;
  }

  /** Every token of this shape in `prompt`; a digit on either side makes it another token. */
  tokens(prompt: string): string[] {
    return pyRowDigits(prompt, this.prefix, this.width).map((digits) => this.prefix + digits);
  }
}

/**
 * Every `kind: key` column of one entry, as the token shape it can put in a prompt: the declared
 * `prefix:` and `width:` build every key of the corpus. A corpus with no key column has no row
 * identity, and a key with no prefix is bare digits, which errs toward refusing.
 */
export function rowIdentityPatterns(entry: unknown): RowIdentity[] {
  const sheets = pyGet(entry, 'sheets', null);
  const holders = pyBool(sheets) ? pyIter(sheets) : [entry];
  const out: RowIdentity[] = [];
  for (const holder of holders) {
    if (!pyIsDict(holder)) continue;
    for (const column of items(pyGet(holder, 'columns', null))) {
      if (!pyIsDict(column) || !pyEq(pyGet(column, 'kind', null), 'key')) continue;
      const prefix = pyStr(pyGet(column, 'prefix', ''));
      const width = pyInt(pyGet(column, 'width', 6));
      const where =
        `${pyStr(pyGet(entry, 'path', null))} ${pyStr(pyGet(holder, 'name', 'document'))}.` +
        `${pyStr(pyGet(column, 'name', null))}`;
      out.push(new RowIdentity(where, prefix, width, pyInt(pyGet(holder, 'rows', 0))));
    }
  }
  return out;
}

/**
 * Refuse a document task whose question addresses a row its prompt does not name, or whose
 * `unasked_` label addresses a cell the prompt does name. `expected_` labels are the scored half's.
 */
export function checkQuestionAgainstPrompt(task: unknown, fixtures: DocumentFixture[]): void {
  if (!pyBool(fixtures)) return;
  const name = pyGet(task, 'name', null);
  const given = pyGet(task, 'prompt', null);
  const prompt = typeof given === 'string' ? given : '';
  const entries = entriesOf(task);
  // Collected across every entry, because the prompt is one.
  const asked = new Map<string, string>();
  const exempt = new Map<string, string>();
  const labels: string[] = [];
  const identities: RowIdentity[] = [];
  for (let n = 0; n < entries.length && n < fixtures.length; n += 1) {
    const fixture = fixtures[n]!;
    const declared = declaredOf(entries[n]);
    for (const identity of rowIdentityPatterns(entries[n])) identities.push(identity);
    for (const [label, value] of answersOf(fixture)) {
      labels.push(label);
      if (label.startsWith(ANSWER_CLAIM_PREFIX)) continue;
      const where = `${fixture.name} ${pyStr(pyGet(declared, label, label))}`;
      const named = prompt.includes(value);
      if (label.startsWith(QUESTION_EXEMPT_PREFIX)) {
        if (!exempt.has(value)) exempt.set(value, where);
        if (named) {
          throw new UnaskedAnswerError(
            `task ${pyReprAny(name)}: answers[${pyRepr(label)}] declares the cell at ${where} to be ` +
              `asked by nothing, but the prompt names the value ${pyRepr(value)} it ` +
              `resolves to. Drop the ${pyRepr(QUESTION_EXEMPT_PREFIX)} prefix so the ` +
              `address is checked against the prompt that uses it.`,
          );
        }
        continue;
      }
      if (!asked.has(value)) asked.set(value, where);
      if (!named) {
        throw new UnaskedAnswerError(
          `task ${pyReprAny(name)}: answers[${pyRepr(label)}] resolves to ${pyRepr(value)} at ${where}, which ` +
            `this task's prompt does not name. The prompt asks about some other row, so ` +
            `a run would score the model on a question its corpus was never asked. Fix ` +
            `the prompt or the address, or rename the label ` +
            `${QUESTION_EXEMPT_PREFIX}${label} if this cell is deliberately asked by ` +
            `nothing.`,
        );
      }
    }
  }
  checkQuestionFloor(name, prompt, labels, asked, exempt, identities);
}

/**
 * A task with a corpus must SAY what its prompt asks about (a question address or an `unasked_`
 * label: silence is not a declaration), and every row identity the prompt names must be the value
 * of a question address.
 */
export function checkQuestionFloor(
  name: unknown,
  prompt: string,
  labels: string[],
  asked: Map<string, string>,
  exempt: Map<string, string>,
  identities: RowIdentity[],
): void {
  if (asked.size === 0 && exempt.size === 0) {
    throw new UnaskedAnswerError(
      `task ${pyReprAny(name)} materialises a corpus but declares neither a question address nor ` +
        `an ${pyRepr(QUESTION_EXEMPT_PREFIX)} label, so it says nothing about what its prompt ` +
        `asks and its prompt may ask for any row at all. Its corpus labels are ` +
        `${pyStr(sorted(labels))}, which are the scored half's and say nothing about the question. ` +
        `Name the cell the prompt asks about, or — if this prompt deliberately asks about ` +
        `no single cell — say so with ${QUESTION_EXEMPT_PREFIX}<label> on the cell it does ` +
        `not ask about, which is then checked against the prompt in the other direction.`,
    );
  }
  for (const identity of identities) {
    for (const token of identity.tokens(prompt)) {
      if (asked.has(token)) continue;
      const span = `${identity.spelling(1)}..${identity.spelling(identity.rows)}`;
      const held = identity.holds(token) ? 'holds' : 'does not hold';
      const declared =
        exempt.size > 0
          ? `; ${pyStr(sorted(exempt.keys()))} are declared asked by nothing.`
          : ', and no cell is declared asked by nothing.';
      throw new UnaskedAnswerError(
        `task ${pyReprAny(name)}: the prompt names the row identity ${pyRepr(token)}, which no question ` +
          `address in this task resolves to, so the task does not say where that row ` +
          `came from. The corpus column ${identity.where} ${held} it (${span}). Question ` +
          `addresses in this task resolve to ${pyStr(sorted(asked.keys()))}` +
          declared +
          " Add answers: {question_<label>: '<part>!<CELL>'} for the row the prompt" +
          ' names, or fix the prompt.',
      );
    }
  }
}
