/**
 * codec — the fact-file bytes, Python against Node, both directions.
 *
 * The property: for every fact in the corpus the bytes Node writes and the bytes Python
 * writes are IDENTICAL, and each runtime parses what the other wrote. A codec that only
 * round-trips its own output is the failure mode this suite exists to catch — the live
 * store already holds files Python wrote, and `_stamp` rewrites one on every recall hit.
 *
 * The corpus is a FROZEN snapshot of real fact files, committed under
 * `fixtures/codec-corpus/`, plus an adversarial set, because real files are not adversarial
 * enough: they carry no empty description, no control character and no astral plane.
 */
import { createHash } from 'node:crypto';
import { mkdirSync, readdirSync, readFileSync, writeFileSync } from 'node:fs';
import { execFileSync } from 'node:child_process';
import { dirname, join, relative } from 'node:path';
import { fileURLToPath, pathToFileURL } from 'node:url';
import { auditFrozenCorpus, corpusIntegrityCase } from '../lib/corpus.mjs';

export const name = 'codec';
export const summary = 'fact-file frontmatter: emit byte-identically, and parse each other';

const here = dirname(dirname(fileURLToPath(import.meta.url)));
const REF = join(here, 'ref', 'codec_ref.py');
const FROZEN_CORPUS = join(here, 'fixtures', 'codec-corpus');

/**
 * How many fact files `fixtures/codec-corpus/facts/` carries — SPELLED, not counted.
 *
 * Deriving it from the same `readdirSync` that builds the corpus would assert nothing; this is
 * the one number in the suite that a `git checkout` has to move. `CORPUS_FLOOR` is 32 and
 * cannot see a fixture that loses ten files, which is exactly the size of shrink the live-store
 * era used to hide.
 */
const FROZEN_FACTS = 56;

const b64 = (s) => Buffer.from(s, 'utf8').toString('base64');
const unb64 = (s) => Buffer.from(s, 'base64').toString('utf8');
const sha = (s) => createHash('sha256').update(s, 'utf8').digest('hex');

/**
 * Where the real fact files come from, and why they are in git rather than under the operator.
 *
 * THE CASE COUNT IS A FUNCTION OF GIT CONTENT. Three cases are generated per corpus fact, and
 * until J55-1 the real half of that corpus was read out of the LIVE project store at
 * `.bantamkit/memory/facts/` — gitignored, untracked, and rewritten by any `memory_save`,
 * `memory_recall` stamp or dream that happened to fire. Measured at one unchanged commit in
 * job54, `--all` reported 8166, 8169 and 8172 cases; measured again in J55-1 at `2b5c2ad`, one
 * `memory_save` between two runs took `--suite codec` from 390 to 393 with no code change.
 * Nothing failed — cases were ADDED — but a gate whose size nobody can reproduce is a gate
 * nobody can quote, and `tokenledger.mjs`'s header already wrote up where that ends: a
 * differential over a live corpus goes red for a reason nobody caused and is then "fixed" by
 * weakening it.
 *
 * WHAT THE LIVE READING WAS FOR IS NOT LOST. Real files carry accidents nobody invents — a
 * description PyYAML decided to single-quote, an em dash surviving a wrap at the 80th column,
 * leaked `</body>` markup in a body, `---` inside another. `fixtures/codec-corpus/` is 56 of
 * those files byte for byte, with the five that should not become public files left out and
 * named in its README. Every shape the live store exhibited survived the cut, including each
 * one with a single carrier.
 *
 * It is read IN PLACE, which the live store never was — a defect in this area destroyed that
 * store's index once. A committed fixture is nobody's working data and the suite only reads it.
 */
function frozenCorpusFacts() {
  const audit = auditFrozenCorpus(FROZEN_CORPUS);
  return { audit, dir: audit.facts, source: FROZEN_CORPUS };
}

/** The adversarial cases. Each one is here because something about it can silently differ. */
function adversarialFacts() {
  const ruler = Array(30).fill('aaaa').join(' ');
  const f = (name, over) => ({
    name,
    description: 'd',
    type: 'project',
    body: 'body',
    links: [],
    last_recalled: null,
    created: null,
    ...over,
  });
  const cases = [
    // the wrap boundary, from both sides
    f('wrap-78', { description: ruler.slice(0, 78) }),
    f('wrap-79', { description: ruler.slice(0, 79) }),
    f('wrap-80', { description: ruler.slice(0, 80) }),
    f('wrap-81', { description: ruler.slice(0, 81) }),
    f('wrap-82', { description: ruler.slice(0, 82) }),
    f('wrap-twice', { description: ruler.slice(0, 180) }),
    f('wrap-thrice', { description: Array(80).fill('aaaa').join(' ') }),
    f('no-space-120', { description: 'w'.repeat(120) }),
    f('wrap-at-a-double-space', { description: `${ruler.slice(0, 70)}  ${ruler.slice(0, 40)}` }),
    // Three-letter words put a word end at column EXACTLY 80, which four-letter words
    // never do. Without these two, `bestWidth = 79` and `column >= bestWidth` both survive
    // the entire corpus — measured.
    f('column-exactly-80', { description: Array(19).fill('aaa').join(' ') }),
    f('column-exactly-80-plus-one', { description: Array(20).fill('aaa').join(' ') }),
    // The guards `start != 0 and end != len(text)` that only the single-quoted writer has.
    // Without a case where the column is already past 80 when the TRAILING space arrives,
    // deleting them survives the corpus — measured.
    f('quoted-trailing-space-past-80', { description: `a: ${'w'.repeat(90)} ` }),
    f('quoted-trailing-space-under-80', { description: `a: ${'w'.repeat(20)} ` }),
    // unicode: the column is codepoints, and allow_unicode keeps these raw
    f('em-dash', { description: 'an em dash — in the middle of an otherwise ordinary description' }),
    f('thai', { description: 'ภาษาไทย ปนกับ ascii ที่ยาวพอจะดันคอลัมน์ให้เกินแปดสิบ และต้องตัดบรรทัดให้ตรงกัน' }),
    f('emoji', { description: 'emoji 🐔 and 👨‍👩‍👧‍👦 a zwj sequence, long enough to push the wrap past the eighty column' }),
    f('astral-at-the-boundary', { description: `aa🐔🐔 ${ruler.slice(0, 76)}` }),
    // the characters that force PyYAML out of plain style
    f('colon-space', { description: 'a: b — a colon and a space' }),
    f('hash-space', { description: 'a #b — a hash after a space' }),
    f('leading-dash', { description: '- a leading dash and a space' }),
    f('trailing-space', { description: 'a trailing space ' }),
    f('leading-space', { description: ' a leading space' }),
    f('lone-quote', { description: "it's got a lone apostrophe" }),
    f('leading-quote', { description: "'a leading apostrophe" }),
    f('quote-in-quoted', { description: "a: it's both" }),
    f('leading-indicators', { description: '#[]{}&*!|>%@` all at the front' }),
    f('document-marker', { description: '--- looks like a document start' }),
    f('dots-marker', { description: '... looks like a document end' }),
    f('control-char', { description: 'a\x01b control character forces double quotes' }),
    f('tab', { description: 'a\tb' }),
    f('newline', { description: 'a\nb' }),
    f('two-newlines', { description: 'a\n\nb' }),
    f('space-then-newline', { description: 'a \nb' }),
    f('newline-then-space', { description: 'a\n b' }),
    f('backslash', { description: 'a\\b and a "quote"' }),
    f('nbsp', { description: 'a\u00a0b non-breaking space' }),
    f('bom-inside', { description: 'a\ufeffb' }),
    // values the resolver would steal back
    f('resolves-null', { description: 'null' }),
    f('resolves-bool', { description: 'yes' }),
    f('resolves-int', { description: '12' }),
    f('resolves-float', { description: '1.5' }),
    f('resolves-date', { description: '2026-08-23' }),
    f('resolves-merge', { description: '<<' }),
    f('empty-description', { description: '' }),
    // links: 0, 1, 3, and awkward items
    f('links-none', { links: [] }),
    f('links-one', { links: ['a'] }),
    f('links-three', { links: ['a', 'b', 'c'] }),
    f('links-awkward', { links: ['a: b', '- c', "it's", '', '2026-08-23', 'x'.repeat(120)] }),
    // dates
    f('dates-both', { created: '2026-08-23', last_recalled: '2026-08-22' }),
    f('dates-created-only', { created: '2026-08-23' }),
    f('dates-null', { created: null, last_recalled: null }),
    // bodies
    f('body-empty', { body: '' }),
    f('body-one-line', { body: 'one line' }),
    f('body-trailing-blanks', { body: 'one\n\n\n\n' }),
    f('body-leading-blanks', { body: '\n\n\none' }),
    f('body-doc-marker-inside', { body: 'one\n---\ntwo' }),
    f('body-python-only-space', { body: '\x1cone\x85' }),
    f('body-js-only-space', { body: '\ufeffone\ufeff' }),
    f('body-ideographic-space', { body: '\u3000one\u3000' }),
    // names at both ends of ^[a-z0-9][a-z0-9-]*$
    f('a', {}),
    f('0', {}),
    f('on', {}),
    f('0-', {}),
    f('z'.repeat(120), {}),
    f('a-b-c-0-1-2', {}),
  ];
  return cases.map((c, i) => ({ ...c, __case: `adv/${c.name}#${i}` }));
}

export async function run(ctx) {
  const factfile = await import(
    pathToFileURL(join(ctx.runtimeTs, 'dist', 'memory', 'factfile.js')).href
  );
  const pyfs = await import(pathToFileURL(join(ctx.runtimeTs, 'dist', 'memory', 'pyfs.js')).href);
  const cases = [];
  const notes = [];

  // ---------------------------------------------------------------- assemble the corpus
  const { audit, dir, source } = frozenCorpusFacts();
  let realFacts = [];
  if (dir) {
    const files = readdirSync(dir).filter((f) => f.endsWith('.md')).sort();
    const parsed = ctx.runPython(REF, {
      op: 'parse',
      texts_b64: files.map((f) => readFileSync(join(dir, f)).toString('base64')),
    }).parsed;
    realFacts = parsed.map((p, i) => {
      if (p.error) throw new Error(`real fact ${files[i]} did not parse in Python: ${p.error}`);
      return {
        name: p.meta.name,
        description: p.meta.description,
        type: p.meta.type,
        body: p.body,
        links: p.meta.links ?? [],
        last_recalled: p.meta.last_recalled ?? null,
        // `_facts` falls back to the file mtime when `created` is absent; that fallback is
        // the store's, not the codec's, so the codec case uses what the file carries.
        created: p.meta.created ?? null,
        __case: `real/${files[i]}`,
      };
    });
    notes.push(
      `frozen corpus: ${realFacts.length} real facts read from ${relative(ctx.repoRoot, source)} ` +
        '(committed; the live project store is NOT read by this suite)',
    );
  } else {
    notes.push(`frozen corpus: MISSING or incomplete at ${relative(ctx.repoRoot, source)}`);
  }

  const corpus = [...realFacts, ...adversarialFacts()];
  notes.push(`corpus: ${corpus.length} facts (${realFacts.length} real + ${corpus.length - realFacts.length} adversarial)`);
  // The gate on the measuring instrument itself. Every case below is generated PER FACT, so
  // a corpus that quietly halves halves the suite — and a suite that compares half as much
  // reports PASS in exactly the same words. This one case is what makes that a failure.
  cases.push(corpusIntegrityCase(audit));
  // And the floor is not enough on its own. It is 32, deliberately far below any real store,
  // so it would sit green through a fixture that lost twenty of its 56 files — which is a
  // larger shrink than the one that went unnoticed for a whole job. This pins the exact
  // committed count against a typed literal, so the only way the corpus changes size is a
  // commit that also changes `FROZEN_FACTS`. It is not a Python-vs-Node comparison; it is the
  // harness asserting what is in git, which is the one thing a differential can never do.
  cases.push({
    name: 'frozen corpus: the committed fixture is intact',
    kind: 'json',
    expected: { facts: FROZEN_FACTS, has_index: true },
    actual: { facts: audit.factCount, has_index: audit.candidates[0].hasIndex },
  });

  // ------------------------------------------------------------------- direction 1: emit
  const pyEmitted = ctx
    .runPython(REF, { op: 'emit', facts: corpus })
    .emitted_b64.map(unb64);

  const nodeEmitted = corpus.map((f) => factfile.formatFact(f));

  for (let i = 0; i < corpus.length; i += 1) {
    cases.push({
      name: `emit ${corpus[i].__case}`,
      kind: 'bytes',
      expected: pyEmitted[i],
      actual: nodeEmitted[i],
    });
  }
  const wrapped = pyEmitted.filter((t) => /\n {2}\S/.test(t.split('---\n', 2)[1] ?? t)).length;
  const digest = sha(pyEmitted.join('\0'));
  notes.push(`${wrapped} of ${corpus.length} emitted files carry PyYAML's 80-column wrap`);
  notes.push(`corpus sha256 (python side, NUL-joined): ${digest}`);
  notes.push(`corpus sha256 (node side,   NUL-joined): ${sha(nodeEmitted.join('\0'))}`);

  // ------------------------------- direction 2: each runtime parses what the other wrote
  // Node's emit is what Python parses, and Python's emit is what Node parses. Doing it
  // the other way round on both sides is the whole point: a codec that only reads its own
  // output proves nothing about a store Python has been writing for months.
  const pyParsedNode = ctx.runPython(REF, {
    op: 'parse',
    texts_b64: nodeEmitted.map(b64),
  }).parsed;

  for (let i = 0; i < corpus.length; i += 1) {
    const f = corpus[i];
    const expectedMeta = {
      name: f.name,
      description: f.description,
      type: f.type,
      created: f.created ?? null,
      last_recalled: f.last_recalled ?? null,
      links: f.links,
    };
    cases.push({
      name: `python parses node's ${f.__case}`,
      kind: 'json',
      expected: { meta: expectedMeta, body: factfile.pyStrip(f.body) },
      actual: pyParsedNode[i],
    });
    let nodeParsed;
    try {
      nodeParsed = factfile.parseFactText(pyEmitted[i]);
    } catch (e) {
      nodeParsed = { error: `${e.name}: ${e.message}` };
    }
    cases.push({
      name: `node parses python's ${f.__case}`,
      kind: 'json',
      expected: { meta: expectedMeta, body: factfile.pyStrip(f.body) },
      actual: nodeParsed,
    });
  }

  // ---------------------------------------------- a file already on disk with CRLF endings
  // Python's `read_text` translates on the way IN; `readFileSync(p,'utf8')` does not. This
  // arm writes a real CRLF file and reads it through both real read paths, so the
  // translation is exercised rather than simulated.
  const crlfDir = join(ctx.scratch, 'crlf');
  mkdirSync(crlfDir, { recursive: true });
  const crlfSamples = [0, 1, 2, 3].map((k) => corpus[Math.floor((k * corpus.length) / 4)]);
  const crlfPaths = [];
  for (const [k, f] of crlfSamples.entries()) {
    const p = join(crlfDir, `crlf-${k}.md`);
    writeFileSync(p, Buffer.from(factfile.formatFact(f).replace(/\n/g, '\r\n'), 'utf8'));
    crlfPaths.push(p);
  }
  const pyRead = ctx.runPython(REF, { op: 'read_file', paths: crlfPaths }).parsed;
  for (const [k, p] of crlfPaths.entries()) {
    let nodeRead;
    try {
      nodeRead = factfile.parseFactText(factfile.decodeFactBytes(readFileSync(p)));
    } catch (e) {
      nodeRead = { error: `${e.name}: ${e.message}` };
    }
    cases.push({
      name: `crlf on disk: ${crlfSamples[k].__case}`,
      kind: 'json',
      expected: pyRead[k],
      actual: nodeRead,
    });
  }

  // ------------------------------------------------------------------------- the clock
  // `created` and `last_recalled` come from `date.today()`, which is LOCAL, while
  // shift-work's `ts` is UTC. `new Date().toISOString().slice(0,10)` is the wrong clock for
  // seven hours a day at UTC+7. Both runtimes are asked for the same instants under a
  // pinned $TZ, so this compares two answers instead of two beliefs about local time.
  const instants = [
    1755990000, // 2025-08-23T21:40Z — already tomorrow east of UTC
    1756000000, // 2025-08-24T00:26Z — still yesterday west of UTC
    1755950000,
    1767225599, // either side of a new year
    1767225600,
    951782400, // a leap day
    4102444799,
  ];
  const zones = ['Asia/Bangkok', 'UTC', 'America/Los_Angeles', 'Pacific/Kiritimati', 'Pacific/Apia'];
  // WINDOWS CANNOT BE PUT IN THESE ZONES AND THE COMPARISON IS THEREFORE NOT ONE.
  //
  // `$TZ` reaches CPython through the C runtime's `_tzset`, and the Windows CRT understands
  // only the POSIX `std offset dst` spelling — never an IANA name. MEASURED, run 32646521489:
  // under all four non-UTC zones the reference answered the IDENTICAL list, the machine's own
  // local dates, while Node honoured the zone; four cases "differed" and not one of them was
  // about `todayLocal`. `time.tzset` does not exist on Windows, so there is no second way to
  // ask. What this stops measuring, priced per RB-P51: on a Windows cell the local-vs-UTC
  // clock is checked at the runner's own offset ONLY — UTC on a GitHub runner — so the seven
  // instants either side of midnight, a new year and a leap day still run, but they run at a
  // single offset and would not catch a `todayLocal` that silently used UTC. The four
  // non-UTC zones are the half a Windows cell cannot carry; every other platform carries it.
  const constructible = process.platform === 'win32' ? zones.filter((z) => z === 'UTC') : zones;
  if (constructible.length !== zones.length) {
    notes.push(
      `windows_cannot_construct: ${zones.length - constructible.length} of ${zones.length} $TZ ` +
      'zones dropped — the Windows CRT reads only "std offset dst", never an IANA name, so the ' +
      'reference ignores $TZ and the comparison measures the runner\'s offset twice. What is ' +
      'thereby not measured: todayLocal at any offset but the runner\'s own.',
    );
  }
  for (const tz of constructible) {
    const py = ctx.runPython(REF, { op: 'today', ts: instants }, { TZ: tz }).dates;
    // A separate Node process: V8 caches the zone, and mutating `process.env.TZ` in-process
    // is not a supported way to ask this question.
    const modUrl = pathToFileURL(join(ctx.runtimeTs, 'dist', 'memory', 'factfile.js')).href;
    const script =
      `const {todayLocal}=await import(${JSON.stringify(modUrl)});` +
      `console.log(JSON.stringify(${JSON.stringify(instants)}.map((t)=>todayLocal(new Date(t*1000)))));`;
    const out = execFileSync(process.execPath, ['--input-type=module', '-e', script], {
      env: { ...process.env, TZ: tz },
      encoding: 'utf8',
    });
    cases.push({ name: `date.today() under TZ=${tz}`, kind: 'json', expected: py, actual: JSON.parse(out) });
  }

  // ------------------------------------------------------------- os.linesep on the way out
  //
  // THIS WAS THE ONE RULING AND IT IS NOW A PLAIN COMPARISON. N2 ruled that the port would
  // write LF on every platform, on the grounds that CRLF "already disagrees with the store's
  // own arithmetic" and that matching it "would make the same Fact emit different bytes on
  // two machines". Both of those describe the REFERENCE: CPython's `_check_index_budget`
  // counts LF text while `write_text` puts CRLF on the disk, and CPython already emits
  // different bytes for one Fact on Windows and on macOS. MEASURED, run 32646521489: the
  // ruling accounted for 83 of the 132 Windows conformance failures — every fact file, every
  // checkpoint, every accounting line, one byte per line — in a store the Python server and
  // this one both read and write on the same machine. The ruling is reversed; what follows
  // are the two halves of the property, and neither of them is allowed to differ.
  //
  // Half one, decidable on EVERY platform: the port's translation is CPython's translation.
  // `newline="\r\n"` asks the same `TextIOWrapper` for the same target explicitly, which is
  // how a POSIX runner gets to see a translation its own `os.linesep` would make a no-op.
  const sample = factfile.formatFact(corpus[0]);
  const windowsBytes = Buffer.from(
    ctx.runPython(REF, { op: 'windows_write', facts: [corpus[0]] }).written_b64[0],
    'base64',
  );
  cases.push({
    name: 'toCrlf is CPython\'s newline translation, not a str.replace that resembles it',
    kind: 'bytes',
    expected: [...windowsBytes],
    actual: pyfs.toCrlf(sample),
  });
  // Half two, also decidable on every platform: what the port writes is what CPython writes
  // HERE. `native_write` is `Path.write_text` with the default `newline=None`, so on a POSIX
  // runner this pins the no-op and on a Windows cell it pins the CRLF — the same case,
  // measuring the platform it is standing on rather than describing the one it is not.
  const nativeBytes = Buffer.from(
    ctx.runPython(REF, { op: 'native_write', facts: [corpus[0]] }).written_b64[0],
    'base64',
  );
  cases.push({
    name: 'Path.write_text on THIS platform, byte for byte',
    kind: 'bytes',
    expected: [...nativeBytes],
    actual: pyfs.pyNewlineOut(sample),
  });
  notes.push(
    `os.linesep here is ${JSON.stringify(pyfs.PY_LINESEP)}; the emitter builds LF text and the ` +
      'writer translates on the way out, which is where CPython does it too. The index budget ' +
      'and both digests stay on the LF text, as the reference computes them.',
  );

  // ------------------------------------------- #120: hand-edited YAML the emitter never writes
  //
  // THE PROPERTY (job65 J65-11, #120). For YAML a human writes into a fact file and PyYAML's
  // emitter never does, the port either reads it EXACTLY as PyYAML does or refuses it with a
  // named `FactParseError` — it never answers a guess. A guess is the bug: `description: |`
  // was read as the string `| hand edited block` and the first recall stamped that guess back
  // to disk, losing the YAML, while `links: [a, b]` refused the whole store Python served.
  // Block scalars (`|`, `>`, every chomping and indentation indicator) and one-line flow
  // sequences of scalars are now READ; anchors, tags, flow mappings, nested or multi-line
  // flow sequences are REFUSED, and that refusal is the ruled difference below.
  //
  // Four shapes of case, because a differential is blind to a regression landing in both:
  //   1. read-alike: the parse, side to side, AND the bytes a stamp writes back, side to side;
  //   2. both refuse: the refusal bit side to side, plus a per-side literal;
  //   3. node refuses where python reads: `ruling:` over the answer, plus a per-side literal
  //      pinning WHO refuses — the case that fails if the port goes back to answering;
  //   4. a seeded corpus of 1500 generated frontmatters, where the port must never answer
  //      differently from the reference and never answer where the reference refuses.
  {
    const fm = (front) => `---\n${front}---\n\nbody\n`;
    const desc = (v) => fm(`name: hand-edited\ndescription: ${v}\ntype: project\ncreated: '2026-10-13'\nlast_recalled: null\nlinks: []\n`);
    const links = (v) => fm(`name: linked\ndescription: d\ntype: project\ncreated: '2026-10-13'\nlast_recalled: null\nlinks: ${v}\n`);
    const blockLinks = (items) => fm(`name: linked\ndescription: d\ntype: project\ncreated: '2026-10-13'\nlast_recalled: null\nlinks:\n${items}\n`);
    // A PyScalar in the shape `jsonable` gives a Python scalar, so the two parses compare.
    const jsonable = (v) => {
      if (v === null || typeof v === 'string') return v;
      if (Array.isArray(v)) return v.map(jsonable);
      if (typeof v === 'object' && typeof v.pyType === 'string') {
        const type = v.pyType.replace(/^datetime\./, '');
        const text = type === 'datetime' ? v.text.replace(' ', 'T') : v.text;
        return `<python ${type} ${text}>`;
      }
      return v;
    };
    const nodeParse = (text) => {
      try {
        const { meta, body } = factfile.parseFactText(text);
        return { meta: Object.fromEntries(Object.entries(meta).map(([k, v]) => [k, jsonable(v)])), body };
      } catch (e) {
        return { error: `${e.name}: ${e.message}`, named: e instanceof factfile.FactParseError };
      }
    };
    const nodeReemit = (text) => {
      try {
        const { meta, body } = factfile.parseFactText(text);
        return factfile.formatFact({
          name: meta.name,
          description: meta.description,
          type: meta.type,
          created: meta.created ?? null,
          last_recalled: meta.last_recalled ?? null,
          links: meta.links ?? [],
          body,
        });
      } catch (e) {
        return `${e.name}: ${e.message}`;
      }
    };

    // 1. READ ALIKE. The first two are the issue's own inputs.
    const readAlike = [
      ['block scalar, the issue\'s input', desc('|\n  hand edited\n  block')],
      ['flow sequence in links, the issue\'s input', links('[a, b]')],
      ['flow sequence in description, the issue\'s input', desc('[a, b]')],
      ['folded', desc('>\n  folded\n  text')],
      ['literal, strip', desc('|-\n  a\n  b')],
      ['literal, keep', desc('|+\n  a\n\n')],
      ['folded, strip', desc('>-\n  a\n  b')],
      ['folded, keep, a more-indented line', desc('>+\n  a\n   b\n  c\n')],
      ['folded, blank lines and a more-indented line', desc('>\n  a\n\n  b\n   c\n  d')],
      ['folded, runs of blank lines', desc('>\n  a\n  b\n\n  c\n\n\n  d')],
      ['literal, indentation indicator', desc('|2\n   a\n  b')],
      ['literal, indicator then strip', desc('|2-\n   a')],
      ['literal, strip then indicator', desc('|-2\n   a')],
      ['literal, header comment', desc('| # c\n  x')],
      ['literal, leading blank line', desc('|\n\n  x')],
      ['literal, a column-0 comment after it', desc('|\n  x\n#c')],
      ['literal, an indented comment line is content', desc('|\n  x\n  #c')],
      ['literal, a tab inside the content', desc('|\n  a\tb')],
      ['literal, non-ascii', desc('|\n  é ü\n  ไทย')],
      ['literal, empty', desc('|')],
      ['literal, a dash line is content', desc('|\n  a\n  - b')],
      ['block scalar as a sequence item', blockLinks('- |\n  x\n- y')],
      ['flow sequence, quoted items', links('[a, \'b c\', "d"]')],
      ['flow sequence, resolved scalars', links('[1, 2026-01-02, true, null, ~]')],
      ['flow sequence, trailing comma', links('[a, b,]')],
      ['flow sequence, no spaces', links('[a,b]')],
      ['flow sequence, padded', links('[ a , b ]')],
      ['flow sequence, inner spaces kept', links('[a  b]')],
      ['flow sequence, a colon with no space', links('[a:b]')],
      ['flow sequence, a hash with no space', links('[a#b]')],
      ['flow sequence, a trailing comment', links('[a] # c')],
      ['flow sequence, a doubled quote', links("['a''b']")],
      ['a comment where the value is', desc('#c')],
      ['spaces before a quoted value', desc("  'x'")],
      ['a comment after a quoted value', desc("'x' #c")],
      ['a comment hard against a quoted value', desc("'x'#c")],
      // job67 J67-3 (#120 remainder, user ruling 2026-10-15): blank lines inside a block
      // sequence — the one ruled shape real hand edits produce — are READ now, as PyYAML
      // reads them, and compared here instead of being refused by name.
      ['block sequence, a blank line between items', blockLinks('- a\n\n- b')],
      ['block sequence, a line of spaces between items', blockLinks('- a\n  \n- b')],
      ['block sequence, a comment line between items', blockLinks('- a\n# c\n- b')],
      ['block sequence, an indented comment line between items', blockLinks('- a\n  # c\n- b')],
      ['block sequence, runs of blank and comment lines', blockLinks('- a\n\n \n# c\n\n- b\n\n- c')],
      ['block sequence, a blank line before the first item', blockLinks('\n- a\n- b')],
      ['block sequence, a comment line before the first item', blockLinks('# c\n- a')],
      ['block sequence, a blank line after a block scalar item', blockLinks('- |\n  x\n\n- y')],
      ['block sequence, a blank line then the next key', fm("name: linked\ndescription: d\nlinks:\n- a\n\n- b\n\ntype: project\ncreated: '2026-10-13'\nlast_recalled: null\n")],
      ['block sequence after "links: " with a trailing space', fm("name: linked\ndescription: d\ntype: project\ncreated: '2026-10-13'\nlast_recalled: null\nlinks: \n- a\n- b\n")],
      ['block sequence after "links:" and a comment', fm("name: linked\ndescription: d\ntype: project\ncreated: '2026-10-13'\nlast_recalled: null\nlinks: # c\n- a\n")],
      ['a plain value, then a line of spaces, then the next key', fm("name: n\ndescription: d\n  \ntype: project\nlinks: []\n")],
    ];
    // 2. BOTH REFUSE. (The two tab rows: the PURE PyYAML scanner refuses them; libyaml reads
    // them, and so does runtime-py's store when libyaml is installed — docs/porting.md, J89-1F.)
    const bothRefuse = [
      ['block scalar, a letter in the header', desc('|x\n  a')],
      ['block scalar, indentation indicator 0', desc('|0\n  a')],
      ['block scalar, a less-indented line not at column 0', desc('|\n  a\n x')],
      ['block scalar, an indicator deeper than the content', desc('|9\n  a')],
      ['an undefined alias', desc('*a')],
      ['an unknown tag', desc('!foo x')],
      ['a directive indicator', desc('%x')],
      ['a reserved @', desc('@x')],
      ['a reserved backtick', desc('`x')],
      ['a stray }', desc('}')],
      ['a stray ]', desc(']')],
      ['a stray ,', desc(', x')],
      ['a mapping key indicator', desc('? x')],
      ['a sequence entry indicator', desc('- x')],
      ['a bare dash', desc('-')],
      ['a mapping value inside a plain scalar', desc('a: b')],
      ['a trailing tab', desc('x\t')],
      ['a tab inside a plain scalar', desc('a\tb')],
      ['flow sequence, a comment inside', links('[a # c]')],
      ['flow sequence, an empty entry', links('[a,, b]')],
      ['flow sequence, only a comma', links('[,]')],
    ];
    // 3. THE CODEC REFUSES, PYYAML READS. By user ruling (2026-10-15, #120's remainder) the PyYAML
    // scanner is not ported, so these eight stay refused by name; since J103-B1 (owner ruling R5)
    // runtime-py refuses them too (it dropped the PyYAML fallback). A store holding one still
    // serves recall AND save on both runtimes: the file is skipped and named (store.mjs).
    const ruled = [
      ['an anchor', desc('&a x')],
      ['a core-schema tag', desc('!!str 5')],
      ['a flow mapping', desc('{a: 1}')],
      ['an empty flow mapping', desc('{}')],
      ['a nested flow sequence', links('[a, [b]]')],
      ['a flow sequence holding a pair', links('[a: b]')],
      ['a flow sequence over two lines', links('[a,\n  b]')],
      ['an anchor on a sequence item', blockLinks('- &a x')],
    ];

    const all = [...readAlike, ...bothRefuse, ...ruled];
    const pyParsed = ctx.runPython(REF, { op: 'parse', texts_b64: all.map(([, t]) => b64(t)) }).parsed;
    const pyReemit = ctx.runPython(REF, { op: 'reemit', texts_b64: readAlike.map(([, t]) => b64(t)) }).reemitted;
    const pyOf = (i) => pyParsed[i];
    const nodeOf = all.map(([, t]) => nodeParse(t));
    const refuses = (r) => r.error !== undefined;

    readAlike.forEach(([label], i) => {
      const { named, ...nd } = nodeOf[i];
      void named;
      cases.push({ name: `#120 read alike: ${label}: the parse`, kind: 'json', expected: pyOf(i), actual: nd });
      const re = pyReemit[i];
      // J103-BX (J103-BR M1, m1): a `description` read as a list is a malformed fact to the
      // store on both runtimes now, so no stamp rewrites it, and the writer refuses it (it would
      // not read back). WAS: PyYAML's re-emitted bytes, which node matched.
      const owned = nd.meta && ['name', 'description', 'type'].find((k) => nd.meta[k] !== null && typeof nd.meta[k] === 'object');
      cases.push({
        name: `#120 read alike: ${label}: the bytes a stamp writes back`,
        kind: 'bytes',
        expected: owned
          ? `Error: cannot emit ${owned}: a list or mapping inside a key the store owns does not read back`
          : re.b64 !== undefined ? unb64(re.b64) : re.error,
        actual: nodeReemit(readAlike[i][1]),
      });
    });
    const o1 = readAlike.length;
    cases.push({
      name: '#120 both refuse: who refuses, side to side',
      kind: 'json',
      expected: bothRefuse.map((_, k) => refuses(pyOf(o1 + k))),
      actual: bothRefuse.map((_, k) => refuses(nodeOf[o1 + k])),
    });
    const o2 = o1 + bothRefuse.length;
    // J103-B1 (owner ruling R5, 2026-12-11): runtime-py dropped the PyYAML fallback, so on these
    // eight it no longer answers as the PyYAML copy above does. Each was a `ruling:` case (Node
    // refuses, PyYAML reads); each is now Node against runtime-py AS IT SHIPS (`runtime_parse`),
    // compared unruled: both refuse, in the codec's one sentence.
    const pyRuntimeRaw = ctx.runPython(REF, { op: 'runtime_parse', texts_b64: ruled.map(([, t]) => b64(t)) }).parsed;
    const pyRuntime = pyRuntimeRaw.map(({ named, ...rest }) => (void named, rest));
    ruled.forEach(([label], k) => {
      const { named, ...nd } = nodeOf[o2 + k];
      void named;
      cases.push({
        name: `J103-B1 #120 both refuse, in the codec's sentence: ${label}`,
        kind: 'json',
        expected: pyRuntime[k],
        actual: nd,
      });
    });

    // The per-side literals: a differential stays green through a regression that lands in
    // both runtimes, so each side is also held to what it is REQUIRED to do.
    const expectBits = (n, bit) => Array.from({ length: n }, () => bit);
    cases.push({
      name: '#120 per side: python reads every read-alike input',
      kind: 'json',
      expected: expectBits(readAlike.length, false),
      actual: readAlike.map((_, i) => refuses(pyOf(i))),
    });
    cases.push({
      name: '#120 per side: node reads every read-alike input',
      kind: 'json',
      expected: expectBits(readAlike.length, false),
      actual: readAlike.map((_, i) => refuses(nodeOf[i])),
    });
    cases.push({
      name: '#120 per side: python refuses every both-refuse input',
      kind: 'json',
      expected: expectBits(bothRefuse.length, true),
      actual: bothRefuse.map((_, k) => refuses(pyOf(o1 + k))),
    });
    cases.push({
      name: '#120 per side: node refuses every both-refuse input, with a named FactParseError',
      kind: 'json',
      expected: expectBits(bothRefuse.length, true),
      actual: bothRefuse.map((_, k) => nodeOf[o1 + k].named === true),
    });
    cases.push({
      name: '#120 per side: the codec-refused inputs — PyYAML reads every one (the copy above)',
      kind: 'json',
      expected: expectBits(ruled.length, false),
      actual: ruled.map((_, k) => refuses(pyOf(o2 + k))),
    });
    cases.push({
      name: 'J103-B1 #120 per side: the codec-refused inputs — runtime-py refuses every one, with a named FactParseError',
      kind: 'json',
      expected: expectBits(ruled.length, true),
      actual: pyRuntimeRaw.map((r) => typeof r.error === 'string' && r.named === true),
    });
    cases.push({
      name: '#120 per side: the ruled inputs — node refuses every one, with a named FactParseError',
      kind: 'json',
      expected: expectBits(ruled.length, true),
      actual: ruled.map((_, k) => nodeOf[o2 + k].named === true),
    });
    // The headline values, spelled, on both sides.
    for (const [side, of] of [['python', pyOf], ['node', (i) => nodeOf[i]]]) {
      cases.push({
        name: `#120 per side: ${side} reads the issue's block scalar as two lines and a newline`,
        kind: 'json',
        expected: 'hand edited\nblock\n',
        actual: of(0).meta?.description,
      });
      cases.push({
        name: `#120 per side: ${side} reads the issue's links: [a, b] as a two-item list`,
        kind: 'json',
        expected: ['a', 'b'],
        actual: of(1).meta?.links,
      });
    }
    cases.push({
      name: '#120 per side: node stamps the issue\'s block scalar back as PyYAML spells it',
      kind: 'bytes',
      expected:
        "---\nname: hand-edited\ndescription: 'hand edited\n\n  block\n\n  '\ntype: project\n" +
        "created: '2026-10-13'\nlast_recalled: null\nlinks: []\n---\n\nbody\n",
      actual: nodeReemit(readAlike[0][1]),
    });

    // 4. A SEEDED CORPUS. The fixed inputs above are the ones somebody thought of; this is
    // the ones nobody did. An LCG so the 1500 are the same 1500 on every run and platform.
    let seed = 120;
    const rnd = () => (seed = (seed * 1103515245 + 12345) % 2147483648) / 2147483648;
    const pick = (a) => a[Math.floor(rnd() * a.length)];
    const words = ['a', 'b c', 'x', '1', 'true', '~', 'null', '2026-01-02', '-x', 'a:b', 'a#b', 'é', '', ' ', '  ', '\t', 'q\tr', "'", '"', '#c', ' #c', 'k: v', '- z'];
    const headers = ['|', '>', '|-', '|+', '>-', '>+', '|1', '|2', '|3', '>2', '|-1', '|2+', '| #c', '|  ', '|0', '|x'];
    const indent = () => ' '.repeat(Math.floor(rnd() * 5));
    const value = () => {
      const r = rnd();
      if (r < 0.55) {
        let s = `${pick(headers)}\n`;
        const n = Math.floor(rnd() * 5);
        for (let k = 0; k < n; k += 1) s += rnd() < 0.2 ? `${indent()}\n` : `${indent()}${pick(words)}\n`;
        return s.replace(/\n$/, rnd() < 0.5 ? '' : '\n');
      }
      if (r < 0.85) {
        const n = Math.floor(rnd() * 4);
        const items = [];
        for (let k = 0; k < n; k += 1) {
          items.push(rnd() < 0.2 ? `'${pick(words)}'` : rnd() < 0.1 ? `"${pick(words)}"` : pick(words));
        }
        return `[${pick(['', ' '])}${items.join(pick([',', ', ', ' ,', ' , ']))}${pick(['', ',', ', ', ' '])}]${pick(['', ' ', ' #c', '#c', ' x'])}`;
      }
      return pick(['&', '*', '!', '%', '@', '`', '{', '}', ',', '?', '-', ':', '#', '']) + pick(words);
    };
    const generated = [];
    for (let k = 0; k < 1500; k += 1) {
      generated.push(
        rnd() < 0.7
          ? fm(`name: n\ndescription: ${value()}\ntype: project\n${rnd() < 0.3 ? '#tail\n' : ''}`)
          : fm(`name: n\ndescription: d\nlinks:\n- ${value()}\n- y\ntype: project\n`),
      );
    }
    const pyGen = ctx.runPython(REF, { op: 'parse', texts_b64: generated.map(b64) }).parsed;
    const guesses = [];
    let read = 0;
    let nodeOnlyRefusals = 0;
    generated.forEach((text, k) => {
      const nd = nodeParse(text);
      const py = pyGen[k];
      if (refuses(nd)) {
        if (!refuses(py)) nodeOnlyRefusals += 1;
        return;
      }
      if (refuses(py) || JSON.stringify(nd) !== JSON.stringify(py)) guesses.push({ text, python: py, node: nd });
      else read += 1;
    });
    cases.push({
      name: '#120 seeded corpus: of 1500 generated frontmatters, node never answers what python does not',
      kind: 'json',
      expected: [],
      actual: guesses.slice(0, 5),
    });
    cases.push({
      name: '#120 seeded corpus: node reads a share of it, so the case above is not vacuous',
      kind: 'json',
      expected: true,
      actual: read >= 500,
    });
    notes.push(
      `#120 seeded corpus: ${read} of 1500 read alike, ${nodeOnlyRefusals} refused by node where python reads, ` +
        `${guesses.length} guesses`,
    );

    // 5. job67 J67-3: A SECOND SEEDED CORPUS, block sequences only, with blank lines, lines of
    // spaces and comment lines between, before and after the items (#120 ruling (b)). Here the
    // property is the strong one: node never answers differently AND never refuses where
    // python reads — every one of these shapes is in the language now. Its own LCG, so the
    // first corpus's 1500 are untouched.
    let seed2 = 6702;
    const rnd2 = () => (seed2 = (seed2 * 1103515245 + 12345) % 2147483648) / 2147483648;
    const pick2 = (a) => a[Math.floor(rnd2() * a.length)];
    const seqItems = ['a', 'b c', "'q'", '"d"', '12', '', '|\n  x', '>\n  y\n  z', 'a #c', 'x\n  cont', 'null', '2026-01-02'];
    const gaps = ['', '', '\n', '  \n', '# c\n', '  # c\n', '\n\n', '   \n# x\n', ' \n  \n'];
    const seqGenerated = [];
    for (let k = 0; k < 1500; k += 1) {
      let seq = pick2(gaps);
      const n = 1 + Math.floor(rnd2() * 4);
      for (let j = 0; j < n; j += 1) seq += `- ${pick2(seqItems)}\n${pick2(gaps)}`;
      seqGenerated.push(
        fm(`name: n\ndescription: d\n${pick2(['', "created: '2026-10-13'\n"])}links:${pick2(['', ' ', ' # c'])}\n${seq}${pick2(['type: project\n', '# t\ntype: project\n'])}`),
      );
    }
    const pySeq = ctx.runPython(REF, { op: 'parse', texts_b64: seqGenerated.map(b64) }).parsed;
    const seqGuesses = [];
    const seqNodeOnly = [];
    let seqRead = 0;
    seqGenerated.forEach((text, k) => {
      const nd = nodeParse(text);
      const py = pySeq[k];
      if (refuses(nd)) {
        if (!refuses(py)) seqNodeOnly.push({ text, node: nd.error });
        return;
      }
      if (refuses(py) || JSON.stringify(nd) !== JSON.stringify(py)) seqGuesses.push({ text, python: py, node: nd });
      else seqRead += 1;
    });
    cases.push({
      name: '#120 block-sequence corpus: of 1500, node never answers what python does not',
      kind: 'json',
      expected: [],
      actual: seqGuesses.slice(0, 5),
    });
    cases.push({
      name: '#120 block-sequence corpus: node never refuses one python reads (blank lines are in the language)',
      kind: 'json',
      expected: [],
      actual: seqNodeOnly.slice(0, 5),
    });
    cases.push({
      name: '#120 block-sequence corpus: python reads at least 1400 of them, so the two cases above are not vacuous',
      kind: 'json',
      expected: true,
      actual: seqRead >= 1400,
    });
    notes.push(`#120 block-sequence corpus: ${seqRead} of 1500 read alike, ${seqNodeOnly.length} node-only refusals, ${seqGuesses.length} guesses`);
    // The headline value, spelled, on both sides.
    const blankIdx = readAlike.findIndex(([label]) => label === 'block sequence, a blank line between items');
    for (const [side, of] of [['python', pyOf], ['node', (i) => nodeOf[i]]]) {
      cases.push({
        name: `#120 per side: ${side} reads links:\\n- a\\n\\n- b as a two-item list`,
        kind: 'json',
        expected: ['a', 'b'],
        actual: of(blankIdx).meta?.links,
      });
    }

    // 6. #176: `formatFact(parseFactText(x))` — the two exported codec functions meet. For
    // every x node READS among the inputs above (the read-alike list and both corpora), the
    // parse handed straight to `formatFact` writes exactly the bytes PyYAML's reference
    // writes back for x (`reemit`). WAS: it threw `cannot emit undefined for key name`.
    {
      const pool = [...readAlike.map(([, t]) => t), ...generated, ...seqGenerated];
      const pyRe = ctx.runPython(REF, { op: 'reemit', texts_b64: pool.map(b64) }).reemitted;
      const misses = [];
      let roundTripped = 0;
      // J103-BX (J103-BR M1, m1): an x whose name, description or type is a list or a mapping is
      // a malformed fact to the store, and the writer refuses it; outside this property, and
      // pinned: every such x is refused by `formatFact` with the writer's sentence.
      const collectionKey = (meta) => ['name', 'description', 'type'].find((k) => meta[k] !== null && typeof meta[k] === 'object');
      const ownedRefusals = [];
      pool.forEach((text, k) => {
        let parsed;
        try {
          parsed = factfile.parseFactText(text);
        } catch {
          return; // not accepted: outside this property
        }
        const key = collectionKey(parsed.meta);
        if (key !== undefined) {
          let said;
          try {
            said = factfile.formatFact(parsed);
          } catch (e) {
            said = `${e.name}: ${e.message}`;
          }
          if (said !== `Error: cannot emit ${key}: a list or mapping inside a key the store owns does not read back`) ownedRefusals.push({ text, node: said });
          return;
        }
        const re = pyRe[k];
        let out;
        try {
          out = factfile.formatFact(parsed);
        } catch (e) {
          out = `${e.name}: ${e.message}`;
        }
        if (re.b64 === undefined || out !== unb64(re.b64)) misses.push({ text, python: re, node: out });
        else roundTripped += 1;
      });
      cases.push({
        name: '#176 per side: formatFact(parseFactText(x)) writes the reference\'s bytes for every x node reads',
        kind: 'json',
        expected: [],
        actual: misses.slice(0, 5),
      });
      cases.push({
        name: '#176 per side: the round trip covers at least 2000 inputs, so the case above is not vacuous',
        kind: 'json',
        expected: true,
        actual: roundTripped >= 2000,
      });
      cases.push({
        name: 'J103-BX per side: formatFact refuses every parsed x whose name, description or type is a collection',
        kind: 'json',
        expected: [],
        actual: ownedRefusals.slice(0, 5),
      });
      notes.push(`#176 round trip: ${roundTripped} inputs, ${misses.length} misses`);
    }
  }


  // ------------------------------------------- #315 (J86-4): nested values in Fact.extra
  //
  // THE PROPERTY. A hand-written key's value may nest — Claude Code's native memory files carry
  // `metadata:\n  type: user` — and the bytes node writes for it are PyYAML's, byte for byte:
  // indentation at every depth, `- ` items under a nested key (at the key's column, as PyYAML's
  // `indentless` puts them), `{}` and `[]` for empty containers, the scalar quoting and the
  // 80-column wrap at depth, key order, and a key PyYAML cannot write simple (123 codepoints or
  // more, or empty) as `? key` / `: value`. WAS: `formatFact` threw `cannot emit object for key
  // metadata`, so a recall stamp on 478 of the 495 native files J86-2 measured failed in node.
  {
    const ruler = Array(30).fill('wrap').join(' ');
    const n = (label, extra) => ({
      name: `nested-${label}`,
      description: 'd',
      type: 'project',
      body: 'body',
      links: [],
      last_recalled: null,
      created: '2026-11-15',
      extra,
      __case: `nested/${label}`,
    });
    const nested = [
      n('two-levels', [['metadata', { node_type: 'memory', type: 'user' }]]),
      n('three-levels', [['metadata', { origin: { tool: { name: 'claude', version: '2' } }, type: 'project' }]]),
      n('list-under-nested-key', [['metadata', { tags: ['alpha', 'beta gamma'], type: 'user' }]]),
      // J103-BX (J103-BR m1): `{}` left these two inputs (WAS `[..., [], {}]` and `none: {}` at
      // three places); the writer refuses `{}` now, pinned beside J103-B6's round trips below.
      n('list-of-lists-and-maps', [['history', [{ at: '2026-01-02', by: 'me' }, ['a', ['b']], []]]]),
      n('empty-containers', [['metadata', { nothing: [], deep: { nothing: [] } }], ['top', []]]),
      n('quoting-at-depth', [
        ['metadata', { date: '2026-08-23', bool: 'yes', int: '12', empty: '', colon: 'a: b', lead: ' x', trail: 'x ', nul: null }],
      ]),
      n('multiline-and-control-at-depth', [['metadata', { nl: 'a\nb', two: 'a\n\nb', ctl: 'a\x01b', tab: 'a\tb' }]]),
      n('wrap-at-depth', [['metadata', { one: ruler, deeper: { two: ruler }, list: [ruler] }]]),
      n('quoted-keys-at-depth', [['metadata', { yes: 'v', 'a b': 'v', '-x': 'v', "it's": 'v', '#c': 'v' }]]),
      n('complex-keys', [['metadata', { ['k'.repeat(123)]: 'v', '': 'empty key', 'a\nb': 'multiline key', ['k'.repeat(122)]: 'simple' }]]),
      n('complex-root-key', [['r'.repeat(123), { a: 'b' }], ['s'.repeat(130), 'plain']]),
      n('unicode-at-depth', [['metadata', { thai: 'ภาษาไทย', emoji: '🐔 and 👨‍👩‍👧‍👦', ['ключ']: 'значение' }]]),
    ];
    const pyNested = ctx.runPython(REF, { op: 'emit', facts: nested }).emitted_b64.map(unb64);
    nested.forEach((f, i) => {
      let out;
      try {
        out = factfile.formatFact(f);
      } catch (e) {
        out = `${e.name}: ${e.message}`;
      }
      cases.push({ name: `emit ${f.__case}`, kind: 'bytes', expected: pyNested[i], actual: out });
    });

    // Two shapes PyYAML writes and node REFUSES, by name, rather than write different bytes:
    // a collection that appears twice (PyYAML: an `&id001` anchor and a `*id001` alias) and an
    // array-index key in a nested mapping (JS's `Object.entries` lists it first, so the object
    // no longer holds the order PyYAML would write). Node's own reader yields neither — it
    // reads no alias and no key that starts with a digit — so no store file reaches them.
    const edges = ctx.runPython(REF, { op: 'nested_edges' });
    const shared = ['x'];
    const refusal = (extra) => {
      try {
        return { wrote: factfile.formatFact(n('edge', extra)) };
      } catch (e) {
        return { refused: `${e.name}: ${e.message}` };
      }
    };
    const edgeCases = [
      ['a collection that appears twice', edges.shared, [['a', shared], ['b', shared]]],
      ['an array-index key in a nested mapping', edges.index_key, [['m', { b: 'y', 1: 'x' }]]],
    ];
    // J103-B1 (owner ruling R5): runtime-py dropped the `safe_dump` write fallback, so it refuses
    // the two shapes in the codec's sentence, as Node does. Each was a `ruling:` case (PyYAML
    // writes, Node refuses); each is now Node against runtime-py AS IT SHIPS, compared unruled.
    // The two `python writes` literals below stay: they pin what PyYAML writes (the copy).
    const pyEdges = ctx.runPython(REF, { op: 'runtime_nested_edges' });
    for (const [label, , extra] of edgeCases) {
      const node = refusal(extra);
      const key = label.startsWith('a collection') ? 'shared' : 'index_key';
      cases.push({
        name: `J103-B1 #315 both refuse, in the codec's sentence: ${label}`,
        kind: 'json',
        expected: pyEdges[key],
        actual: node,
      });
      cases.push({
        name: `#315 per side: node refuses ${label}, by name`,
        kind: 'json',
        expected: true,
        actual: 'refused' in node && /^Error: cannot emit /.test(node.refused),
      });
      cases.push({
        name: `J103-B1 #315 per side: runtime-py refuses ${label}, by name`,
        kind: 'json',
        expected: true,
        actual: 'refused' in pyEdges[key] && /^Error: cannot emit /.test(pyEdges[key].refused),
      });
    }
    cases.push({
      name: '#315 per side: python writes an alias for a collection that appears twice',
      kind: 'string',
      expected: 'a: &id001\n- x\nb: *id001\n',
      actual: edges.shared,
    });
    cases.push({
      name: '#315 per side: python writes an integer-like nested key quoted, in insertion order',
      kind: 'string',
      expected: "m:\n  b: y\n  '1': x\n",
      actual: edges.index_key,
    });

    // J103-B6: the codec reads back everything it writes. Until J103-B6 each of these was WRITTEN
    // by both runtimes (the bytes above) and then REFUSED by both readers (J103-B1 measured 301 of
    // 1,500 fuzz facts), so a save updating a hand-written fact lost it. One fact per
    // shape class: both write the same bytes, both read them back, and each side reads back the
    // values it was given (red on base: both refused). `{}` stays refused (owner ruling #120,
    // FINAL, 2026-10-15) and is pinned so below.
    const rt = (label, over) => ({ name: `rt-${label}`, description: 'd', links: [], keywords: [], extra: [], ...over, __label: label });
    const roundTrips = [
      rt('a block sequence under a nested key', { extra: [['metadata', { tags: ['alpha', 'beta gamma'], type: 'user' }]] }),
      rt('a mapping two levels down', { extra: [['metadata', { origin: { tool: { name: 'claude', version: '2' } }, type: 'project' }]] }),
      rt('a collection inside a list', { extra: [['history', [{ at: '2026-01-02', by: 'me' }, ['a', ['b']], [], 'x']]] }),
      rt('a key the plain pattern does not take, at the root', { extra: [['True', 'x'], ['on', 'y'], ['a b', 'z'], ['ключ', 'v'], ['-x', 'w'], ['x.y', 'u']] }),
      rt('a quoted or odd key at depth', { extra: [['metadata', { yes: 'v', 'a b': 'v', '-x': 'v', "it's": 'v', '#c': 'v' }]] }),
      rt('a complex (? key) at the root and at depth', { extra: [['r'.repeat(123), { a: 'b' }], ['metadata', { ['k'.repeat(123)]: 'v', '': 'empty key', 'a\nb': 'multiline key' }]] }),
      rt('a multi-line, control or wrapped scalar at depth', { extra: [['metadata', { nl: 'a\nb', two: 'a\n\nb', ctl: 'a\x01b', one: ruler, deeper: { two: ruler }, list: [ruler] }]] }),
      rt('a value ending in --- or holding a --- line', { description: 'a subject---', links: ['link---', '---', 'a\n---\nb'], keywords: ['kw---'] }),
    ];
    const nodeFact = (f) => ({ name: f.name, description: f.description, type: 'project', body: 'b', links: f.links, keywords: f.keywords, last_recalled: null, created: '2026-10-13', extra: f.extra });
    const pyRt = ctx.runPython(REF, { op: 'runtime_roundtrip', facts: roundTrips.map(({ __label, ...f }) => f) }).results;
    const wanted = (f) => ({ description: f.description, links: f.links, ...(f.keywords.length ? { keywords: f.keywords } : {}), ...Object.fromEntries(f.extra) });
    const pickRead = (meta, f) => (meta === undefined ? undefined : Object.fromEntries(Object.keys(wanted(f)).map((k) => [k, meta[k] === undefined ? '<absent>' : meta[k]])));
    roundTrips.forEach((f, i) => {
      let text = null;
      let node;
      try {
        text = factfile.formatFact(nodeFact(f));
        node = { wrote: text, read: factfile.parseFactText(text).meta };
      } catch (e) {
        node = { wrote: text, refused: `${e.name}: ${e.message}` };
      }
      const py = pyRt[i];
      cases.push({ name: `J103-B6 round trip, both write the same bytes: ${f.__label}`, kind: 'bytes', expected: py.wrote ?? '', actual: node.wrote ?? '' });
      cases.push({ name: `J103-B6 round trip, both read back alike: ${f.__label}`, kind: 'json', expected: py.read ?? { refused: py.refused }, actual: node.read ?? { refused: node.refused } });
      cases.push({ name: `J103-B6 per side: node reads back what it wrote: ${f.__label}`, kind: 'json', expected: wanted(f), actual: pickRead(node.read, f) ?? { refused: node.refused } });
      cases.push({ name: `J103-B6 per side: runtime-py reads back what it wrote: ${f.__label}`, kind: 'json', expected: wanted(f), actual: pickRead(py.read, f) ?? { refused: py.refused } });
    });
    // The one class J103-B6 leaves refused on READ: `{}` (#120's ruling names "an empty flow
    // mapping"). J103-BX (J103-BR m1): WAS written by both (PyYAML's bytes, `top: {}`) and then
    // refused by both readers; NOW refused by both WRITERS, so it is never written: the codec
    // does not write what it refuses to read. Side to side, and a literal per side below.
    const writeRefusal = (fact) => {
      try {
        return { wrote: factfile.formatFact(fact) };
      } catch (e) {
        return { refused: `${e.name}: ${e.message}` };
      }
    };
    // J103-BX (J103-BR m1, J103-B6's three stopped shapes): each refused by the writer, in the
    // emitter's `cannot emit` family, on both runtimes. WAS written, then refused on read.
    const stopped = [
      ['an empty mapping {}', rt('empty', { extra: [['top', {}]] }), 'cannot emit top: an empty mapping is written as {}, which does not read back'],
      ['an empty mapping {} two levels down', rt('empty-deep', { extra: [['m', { n: {} }]] }), 'cannot emit m.n: an empty mapping is written as {}, which does not read back'],
      ['an empty mapping {} in a list', rt('empty-list', { extra: [['h', ['a', {}]]] }), 'cannot emit h[1]: an empty mapping is written as {}, which does not read back'],
      ['a list inside links', rt('links-list', { links: [['a']] }), 'cannot emit links[0]: a list or mapping inside a key the store owns does not read back'],
      ['a mapping inside links', rt('links-map', { links: [{ a: 'b' }] }), 'cannot emit links[0]: a list or mapping inside a key the store owns does not read back'],
      ['a list inside keywords', rt('kw-list', { keywords: [['a']] }), 'cannot emit keywords[0]: a list or mapping inside a key the store owns does not read back'],
      ['a description list', rt('desc-list', { description: ['a', 'b'] }), 'cannot emit description: a list or mapping inside a key the store owns does not read back'],
      ['a description mapping', rt('desc-map', { description: { a: 'b' } }), 'cannot emit description: a list or mapping inside a key the store owns does not read back'],
      ['an array-index key at the top level', rt('index-key', { extra: [['7', 'x']] }), 'cannot emit key 7: an array-index key is listed first by Object.entries, so the mapping no longer holds its own order'],
    ];
    const pyStopped = ctx.runPython(REF, { op: 'runtime_roundtrip', facts: stopped.map(([, f]) => (({ __label, ...g }) => g)(f)) }).results;
    stopped.forEach(([label, f, sentence], i) => {
      const node = writeRefusal(nodeFact(f));
      const py = pyStopped[i].refused !== undefined ? { refused: pyStopped[i].refused } : { wrote: pyStopped[i].wrote };
      cases.push({ name: `J103-BX the writer refuses what the readers refuse, side to side: ${label}`, kind: 'json', expected: py, actual: node });
      for (const [side, said] of [['python', py], ['node', node]]) {
        cases.push({ name: `LITERAL: J103-BX ${side}: the writer refuses ${label}`, kind: 'json', expected: { refused: `Error: ${sentence}` }, actual: said });
      }
    });
    // Still written and read back: `[]` (a list, empty) at any depth, and a list in an owned
    // key that is not `name`/`description`/`type` and holds scalars (`links`, `status`).
    const kept = rt('kept', { links: ['a'], extra: [['t', []], ['m', { n: [] }]] });
    const keptNode = writeRefusal(nodeFact(kept));
    const [keptPy] = ctx.runPython(REF, { op: 'runtime_roundtrip', facts: [(({ __label, ...g }) => g)(kept)] }).results;
    cases.push({ name: 'J103-BX an empty list at any depth is still written, side to side', kind: 'bytes', expected: keptPy.wrote ?? '', actual: keptNode.wrote ?? '' });
    cases.push({ name: 'J103-BX per side: node reads back the empty lists it wrote', kind: 'json', expected: { t: [], m: { n: [] } }, actual: keptNode.wrote ? (({ t: x, m }) => ({ t: x, m }))(factfile.parseFactText(keptNode.wrote).meta) : keptNode });

    // J103-BX (an npm defect older than job B, J103-BR): a `FactParseError` is named
    // `FactParseError` on both runtimes; Node's was `Error` (the inherited name). Per side.
    let parseErr;
    try {
      factfile.parseFactText('x');
      parseErr = 'no error';
    } catch (e) {
      parseErr = { name: e.name, isFactParseError: e instanceof factfile.FactParseError, message: e.message };
    }
    const [pyParseErr] = ctx.runPython(REF, { op: 'runtime_parse', texts_b64: [b64('---\nname: x\nk: &a b\n---\n\nb\n')] }).parsed;
    cases.push({ name: 'LITERAL: J103-BX node: parseFactText refuses with an error named FactParseError', kind: 'json', expected: { name: 'FactParseError', isFactParseError: true, message: "expected 3 parts from split('---\\n', 2), got 1" }, actual: parseErr });
    cases.push({ name: 'LITERAL: J103-BX python: the codec refuses with an error named FactParseError', kind: 'json', expected: true, actual: typeof pyParseErr.error === 'string' && pyParseErr.error.startsWith('FactParseError: ') && pyParseErr.named === true });

    // J103-BX (J103-BR m3): `splitFactText` keeps the pre-J103-B6 split for a hand-written file
    // whose frontmatter line ENDS in `---` with body text before the next `---` line (the
    // line-start split does not parse there, the old one does). Side to side and a literal.
    const glued = '---\nname: g\ndescription: d\ntype: project\nnote: x---\nbody line\n\n---\n\nmore\n';
    let gluedNode;
    try {
      gluedNode = factfile.parseFactText(glued);
    } catch (e) {
      gluedNode = { error: `${e.name}: ${e.message}` };
    }
    const [gluedPy] = ctx.runPython(REF, { op: 'runtime_parse_split', texts_b64: [b64(glued)] }).parsed;
    cases.push({ name: 'J103-BX a line ending in --- before body text, side to side', kind: 'json', expected: gluedPy, actual: gluedNode });
    cases.push({ name: 'LITERAL: J103-BX node: a line ending in --- before body text reads as before J103-B6', kind: 'json', expected: { meta: { name: 'g', description: 'd', type: 'project', note: 'x' }, body: 'body line\n\n---\n\nmore' }, actual: gluedNode });

    // J103-B6: a lone-surrogate escape below the top level reads as U+FFFD on both (#212's rule,
    // which runtime-py's `well_formed_frontmatter` always applied at every depth and Node applied
    // to top-level values and top-level list items only).
    const surrogate = '---\nname: n\ndescription: d\nmetadata:\n  k: "\\ud800x"\n  deeper:\n    l:\n    - "\\udc00"\n---\n\nb\n';
    let surrogateNode;
    try {
      surrogateNode = { meta: factfile.parseFactText(surrogate).meta };
    } catch (e) {
      surrogateNode = { error: `${e.name}: ${e.message}` };
    }
    const [surrogatePy] = ctx.runPython(REF, { op: 'runtime_parse', texts_b64: [b64(surrogate)] }).parsed;
    cases.push({ name: 'J103-B6 a lone surrogate escape two levels down reads as U+FFFD, side to side', kind: 'json', expected: surrogatePy.meta ?? surrogatePy, actual: surrogateNode.meta ?? surrogateNode });
    cases.push({ name: 'J103-B6 per side: node reads a nested lone surrogate escape as U+FFFD', kind: 'json', expected: { k: '\ufffdx', deeper: { l: ['\ufffd'] } }, actual: surrogateNode.meta?.metadata ?? surrogateNode });

    // J103-B6 property, both runtimes: every fact the writer accepts reads back equal. A seeded
    // fuzz of RT_FACTS facts whose hand-written keys hold collections to depth 4 (lists, mappings,
    // `[]`, odd and complex keys, multi-line, wrapped and `---`-holding scalars), written by each
    // runtime's own writer and read by its own store reader. Not generated: `{}` (#120, refused
    // by ruling), an array-index key (the writer refuses one in a nested mapping; at the root it
    // is the class J103-B6 stopped on), a lone surrogate (#212 normalises it on read) and U+0085 /
    // U+2028 / U+2029 (the #315 ruling keeps the spaces after them); those are ts2py-codec's.
    const RT_FACTS = 1500;
    let seed = 1036;
    const rnd = () => {
      seed = (seed + 0x6d2b79f5) | 0;
      let t = Math.imul(seed ^ (seed >>> 15), 1 | seed);
      t = (t + Math.imul(t ^ (t >>> 7), 61 | t)) ^ t;
      return ((t ^ (t >>> 14)) >>> 0) / 4294967296;
    };
    const pick = (xs) => xs[Math.floor(rnd() * xs.length)];
    const KEYS = ['k', 'a b', 'on', 'yes', 'null', 'True', "it's", '#c', '-x', 'a: b', 'ключ', '1x', 'x.y', '"q"', 'k'.repeat(125), '', 'a\nb', 'x\ty', 'tags', 'type', 'links', '<<', '~'];
    const SC = ['v', 'a\nb', 'a\n\nb', '', ' lead', 'trail ', '12', 'yes', 'null', '2026-01-02', 'x---', '---', '--- x', 'a\n---\nb', '...', 'a: b', '#c', ruler, 'ภาษาไทย', '🐔', 'a\x01b', 'a\tb', "it's", '"dq"', '[x]', '{x}', '- x', '? x', null];
    const coll = (d) => {
      const r = rnd();
      if (d >= 4 || r < 0.35) return pick(SC);
      if (r < 0.65) return Array.from({ length: Math.floor(rnd() * 4) }, () => coll(d + 1));
      const o = {};
      for (let m = 1 + Math.floor(rnd() * 3); m > 0; m -= 1) o[pick(KEYS)] = coll(d + 1);
      return o;
    };
    const ROOT = ['metadata', 'history', 'zz', 'ключ ключ', 'k'.repeat(124), "'q'", 'True', 'on', 'a.b', '-y'];
    const fuzz = Array.from({ length: RT_FACTS }, (_, i) => {
      const extra = [];
      for (let j = Math.floor(rnd() * 4); j > 0; j -= 1) extra.push([`${pick(ROOT)}${j}`, coll(0)]);
      return { name: `p-${i}`, description: pick(SC.filter((x) => x !== null)), links: rnd() < 0.3 ? [pick(SC.filter((x) => x !== null))] : [], keywords: [], extra };
    });
    const pyFuzz = ctx.runPython(REF, { op: 'runtime_roundtrip', facts: fuzz }).results;
    const tally = { written: 0, bytesDiffer: [], nodeRefused: [], pyRefused: [], nodeUnequal: [], pyUnequal: [], readsDiffer: [] };
    fuzz.forEach((f, i) => {
      let text = null;
      let read;
      try {
        text = factfile.formatFact(nodeFact(f));
        tally.written += 1;
        read = factfile.parseFactText(text).meta;
      } catch (e) {
        tally.nodeRefused.push(`${i}: ${e.message}`);
      }
      const py = pyFuzz[i];
      if (py.wrote !== text) tally.bytesDiffer.push(i);
      if (py.refused !== undefined) tally.pyRefused.push(`${i}: ${py.refused}`);
      const want = JSON.stringify(wanted(f));
      if (read !== undefined && JSON.stringify(pickRead(read, f)) !== want) tally.nodeUnequal.push(i);
      if (py.read !== undefined && JSON.stringify(pickRead(py.read, f)) !== want) tally.pyUnequal.push(i);
      if (read !== undefined && py.read !== undefined && JSON.stringify(read) !== JSON.stringify(py.read)) tally.readsDiffer.push(i);
    });
    for (const [what, list] of Object.entries(tally)) {
      if (what === 'written') continue;
      cases.push({ name: `J103-B6 property (${RT_FACTS} seeded facts): ${what}`, kind: 'json', expected: [], actual: list.slice(0, 20) });
    }
    cases.push({ name: `J103-B6 property: node's writer accepts all ${RT_FACTS}`, kind: 'json', expected: RT_FACTS, actual: tally.written });
    notes.push(`J103-B6 property: ${RT_FACTS} seeded facts with nested hand-written keys; node refused ${tally.nodeRefused.length}, runtime-py refused ${tally.pyRefused.length}, unequal ${tally.nodeUnequal.length}/${tally.pyUnequal.length}`);
    notes.push(`J103-B6 round trip: ${roundTrips.length} shape classes written and read back by both; {} refused by both (#120)`);
    notes.push(`#315 nested values: ${nested.length} facts emitted by both; 2 shapes node refuses by name`);
  }

  return { cases, notes };
}
