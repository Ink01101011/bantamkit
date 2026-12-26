/**
 * charsets — the port's copy of CPython's codec registry, against the registry itself.
 *
 * THE PROPERTY: `runtime-ts/src/charsets.ts` is not a second registry kept in step by hand;
 * it is CPython's, written out by `runtime-ts/scripts/charsets-table.py`, and this suite is
 * what makes that a measurement. Two comparisons, because two things drift independently:
 *
 *   1. THE FILE AGAINST THE GENERATOR. The checked-in `charsets.ts` is compared byte for byte
 *      with what the generator writes today, header line excluded — the header names the
 *      interpreter's version, which the note reports instead, so a `3.12.13` venv and a
 *      `3.12.x` CI runner compare the tables and not the banner. An edited script whose
 *      output was never regenerated fails here.
 *   2. THE TABLES AGAINST THE INTERPRETER. For every codec the port carries, all 256 bytes
 *      are decoded by the REFERENCE (`bytes([b]).decode(codec, errors="replace")`, computed
 *      in `ref/charsets_ref.py`, not read back from the generator) and compared to what the
 *      port's table says — the low half is ASCII unless the table carries a `low` (the
 *      EBCDIC pages). The alias map and the module list are compared whole. A CPython that
 *      changed a table, added an alias or dropped a module fails here even if the file and
 *      the generator still agree with each other.
 *   3. THE KEY SETS, so the comparison runs BOTH WAYS. Comparison 2 is driven by the PORT'S
 *      key list, so until review round 4 it could see a table that changed and never one that
 *      VANISHED — a lost codec lost its case and the run stayed green (M7 / I3-F7). Two cases
 *      now compare the loaded artefact's key set against the generator's, so a port that drops
 *      a table fails as surely as an interpreter that drops a module.
 *
 * Nothing in comparisons 1-3 is a ruling: the port is REQUIRED to answer for the registry it
 * was generated from, and a difference there is a stale file, never a decision.
 *
 *   4. THE TEN CJK CODECS, WHICH ARE NOT IN THAT FILE AT ALL, and where the two sides are
 *      RULED to differ. `charsets.ts` carries single-byte tables; `euc_jp`, `euc_kr`,
 *      `cp932`, `gb18030`, `gbk`, `shift_jis`, `big5`, `big5hkscs`, `cp949` and `gb2312` go
 *      through ICU's `TextDecoder` instead (`docread.ts` `MULTI_BYTE_LABELS`), and the six
 *      `iso2022_jp*` labels through ICU's `iso-2022-jp` whole (`ESCAPE_LABELS`). ICU's
 *      tables are not CPython's. Roadmap row 8 (o) has said so in prose since 2026-08-29
 *      with ten per-codec counts beside it, and until 2026-09-06 NOTHING compared them — the
 *      port could have changed in either direction and no run would have gone red.
 *      See `PINNED` below for what each case holds.
 *
 *   5. THE SAME CODECS, AS `cjkseams.ts` DECODES THEM (#316 J105-PT48). Node only: CPython's
 *      tables written by `charsets-table.py --cjk`, held equal to the reference on every one-
 *      and two-byte string, the longer sequences and the 300 seeded inputs. The reader still
 *      goes through ICU until it is switched over, so comparison 4's literals stay.
 */
import { createHash } from 'node:crypto';
import { readFileSync } from 'node:fs';
import { dirname, join } from 'node:path';
import { fileURLToPath, pathToFileURL } from 'node:url';

import { j96CharsetCases } from '../lib/charsets_j96.mjs';

export const name = 'charsets';
export const summary =
  'the port\'s codecs against the live CPython registry: the generator\'s output, every single-byte table, and the CJK and stateful decoders';

const here = dirname(dirname(fileURLToPath(import.meta.url)));
const REF = join(here, 'ref', 'charsets_ref.py');
const CJK_REF = join(here, 'ref', 'cjk_ref.py');
const TABLES_REF = join(here, 'ref', 'cjk_tables_ref.py');
const STATEFUL_REF = join(here, 'ref', 'stateful_ref.py');
const GENERATED_REF = join(here, 'ref', 'generated_tables_ref.py');

const ASCII = Array.from({ length: 128 }, (_, i) => String.fromCharCode(i)).join('');
const HEADER = /^\/\/ Registry: CPython .*\n/m;
/** The expat the generating interpreter links, named in a comment: it moves with a patch release. */
const EXPAT = /\(expat_\d+\.\d+\.\d+\)/;

// --------------------------------------------------------------------------- the CJK half

/**
 * The ten codecs `cjkseams.ts` carries, in the order roadmap row 8 (o) lists them. `iso2022_jp` is
 * measured separately below, because it is a STATEFUL codec and a corpus of random bytes says
 * almost nothing about one.
 */
const CJK = ['euc_jp', 'euc_kr', 'cp932', 'gb18030', 'gbk', 'shift_jis', 'big5', 'big5hkscs', 'cp949', 'gb2312'];

/** The six `bytecodecseams.ts` carries (J105-PT51). */
const BYTE = ['johab', 'cp950', 'euc_jis_2004', 'euc_jisx0213', 'shift_jis_2004', 'shift_jisx0213'];

/**
 * The reader was on ICU until J105-PT51 and differed here; it is compared with CPython now. The
 * literals anchor the REFERENCE half, so a corpus or a CPython table that moves is told apart
 * from a port that moved (CPython 3.12.13).
 */
const CORPUS_DIGEST = '369de783e62618e2';
const PINNED = {
  euc_jp: '7289cdfec3e912e5',
  euc_kr: '978b7b1da534813c',
  cp932: '875dda57133db1db',
  gb18030: '33e4579b6744ffa4',
  gbk: '003ef6a4ae74990d',
  shift_jis: '42b377a0bd9e135f',
  big5: 'bd0b21f9e13d241d',
  big5hkscs: '31c933aa6e444f4f',
  cp949: 'b9ce92c20bc1f46d',
  gb2312: '9ef56d61450232a1',
};

const ISO = {
  module: 'iso2022_jp',
  census: 7008,
  censusReference: 'd44d3ac621d7e088',
  textInputs: 900,
  textReference: '128027bf5203f722',
};

/**
 * The unit separator, and never a newline or a comma: it cannot occur in a decoded answer
 * here (no CJK codec produces U+001F from a byte that is not 0x1F, and 0x1F alone decodes to
 * U+001F on both sides), so joining on it cannot make two different answer LISTS hash alike.
 */
const SEP = String.fromCharCode(31);

/** 64 bits of SHA-256 over the joined list — enough that a changed answer cannot collide. */
const digest = (parts) => createHash('sha256').update(parts.join(SEP), 'utf8').digest('hex').slice(0, 16);

/**
 * The KEY SET the generator writes for one of its two tables, read out of the generator's own
 * stdout — which is the only place the reference's answer to "which codecs belong here" exists.
 *
 * WHY THIS FUNCTION EXISTS (review round 4, M7 / I3-F7). Every per-codec case below is driven
 * by `Object.keys(charsets.SINGLE_BYTE_TABLES)` — the PORT'S OWN key list. That direction
 * catches a table whose contents drifted; it cannot catch a table that is GONE, because a
 * codec the port has lost simply generates no case. Measured on the shipped artefact
 * `runtime-ts/dist/charsets.js`, the file the port executes and `package.json` `files:`
 * ships: change one codepoint of `cp437` and the suite goes red (93 cases, 1 failure), but
 * DELETE the whole `cp437` entry and it stays green at 92 cases and 0 failures. The header
 * three lines up claims "a CPython that … dropped a module fails here", and that is true; the
 * converse was not, and the only signal was a case count nobody asserts.
 *
 * The `src/charsets.ts` byte comparison does not close it either: that case compares SOURCE
 * against the generator, and the mutation above is in `dist`. Nothing compared what the port
 * actually loads against what the reference says should be there.
 *
 * `json.dumps(..., indent=2)` writes valid JSON, so the object is parsed rather than scraped:
 * find the assignment, take the object between the first `{` after `=` and the `};` that
 * closes it at column 0.
 */
function generatedKeys(generated, constName) {
  const at = generated.indexOf(`export const ${constName}`);
  if (at < 0) return `<the generator wrote no ${constName}>`;
  const open = generated.indexOf('{', generated.indexOf('=', at));
  const close = generated.indexOf('\n};', open);
  if (open < 0 || close < 0) return `<could not read ${constName} out of the generator's output>`;
  try {
    return Object.keys(JSON.parse(generated.slice(open, close + 2))).sort();
  } catch (e) {
    return `<${constName} did not parse: ${e.message}>`;
  }
}

/** The corpus of one codec, `inputs` of `ref/cjk_tables_ref.py` in the same order. */
function* cjkInputs(codec) {
  for (let a = 0; a < 256; a += 1) yield Buffer.from([a]);
  for (let a = 0; a < 256; a += 1) for (let b = 0; b < 256; b += 1) yield Buffer.from([a, b]);
  let state = 48n;
  const rnd = (n) => {
    state = (state * 1103515245n + 12345n) % 2147483648n;
    return Number((state >> 16n) % BigInt(n));
  };
  const alphabet = [0x30, 0x35, 0x39, 0x41, 0x81, 0x84, 0x8e, 0x8f, 0x90, 0xa1, 0xa4, 0xb0, 0xd4, 0xe3, 0xfe, 0xff];
  for (let k = 0; k < 20000; k += 1) {
    const length = 1 + rnd(12);
    const bytes = [];
    for (let j = 0; j < length; j += 1) bytes.push(rnd(3) ? alphabet[rnd(16)] : rnd(256));
    yield Buffer.from(bytes);
  }
  if (codec === 'euc_jp' || codec.startsWith('euc_jis')) for (let a = 0; a < 256; a += 1) for (let b = 0; b < 256; b += 1) yield Buffer.from([0x8f, a, b]);
  if (codec === 'gb18030') {
    for (let k = 0; k < 126 * 10 * 126 * 10; k += 7) {
      yield Buffer.from([0x81 + Math.floor(k / 12600), 0x30 + (Math.floor(k / 1260) % 10), 0x81 + (Math.floor(k / 10) % 126), 0x30 + (k % 10)]);
    }
  }
  if (codec === 'euc_kr') {
    for (let k = 0; k < 20000; k += 1) {
      const x0 = 0xa0 + rnd(33);
      const x1 = 0xbe + rnd(23);
      const x2 = rnd(4) === 0 ? 0xd4 : 0xa0 + rnd(33);
      const s = [0xa4, 0xd4, 0xa4, x0, 0xa4, x1, 0xa4, x2];
      if (rnd(8) === 0) {
        const value = rnd(256); // drawn before the place, as Python evaluates the assignment
        s[rnd(8)] = value;
      }
      yield Buffer.from(s.slice(0, rnd(8) ? 8 : rnd(8)));
    }
  }
}

const DESIGNATIONS = {
  iso2022_jp: ['$B', '$@', '(J'],
  iso2022_jp_1: ['$B', '$@', '$(D', '(J'],
  iso2022_jp_2: ['$B', '$@', '$(D', '$A', '$(C', '(J'],
  iso2022_jp_2004: ['$(Q', '$(P', '$B'],
  iso2022_jp_3: ['$(O', '$(P', '$B'],
  iso2022_jp_ext: ['$B', '$@', '$(D', '(J', '(I'],
};

/** `every` of `ref/stateful_ref.py` in the same order. */
function* everyInput(codec) {
  const bytes = (text, ...more) => Buffer.from([...Buffer.from(text, 'latin1'), ...more]);
  const head = { hz: ['~{'], utf_7: ['+', '+2AA'], iso2022_kr: ['\x1b$)C\x0e'] }[codec] ?? [''];
  for (const prefix of head) for (let a = 0; a < 256; a += 1) for (let b = 0; b < 256; b += 1) yield bytes(prefix, a, b);
  for (const mark of DESIGNATIONS[codec] ?? []) {
    for (let a = 0x20; a < 0x80; a += 1) for (let b = 0x20; b < 0x80; b += 1) yield bytes(`\x1b${mark}`, a, b);
  }
  if (codec.startsWith('iso2022')) {
    for (const first of '()$.&') {
      for (let b = 0x20; b < 0x80; b += 1) for (let c = 0x20; c < 0x80; c += 1) yield bytes(`\x1b${first}`, b, c);
    }
    for (const g2 of ['', '\x1b.A', '\x1b.F', '\x1b.B']) for (let a = 0; a < 256; a += 1) yield bytes(`${g2}\x1bN`, a);
  }
}

/** The port's answer in `answer`'s shape (`ref/stateful_ref.py`). */
function statefulAnswer(stateful, bytes, codec) {
  let first = [];
  try {
    const text = stateful.decodeStateful(bytes, codec, (start, end, reason) => {
      if (first.length === 0) first = [start, end, reason];
    });
    return [Buffer.from(text, 'utf16le').toString('hex'), ...first];
  } catch (e) {
    if (e?.name !== 'RuntimeError') throw e;
    return ['raise'];
  }
}

export async function run(ctx) {
  const charsets = await import(pathToFileURL(join(ctx.runtimeTs, 'dist', 'charsets.js')).href);
  const source = readFileSync(join(ctx.runtimeTs, 'src', 'charsets.ts'), 'utf8');
  const codecs = Object.keys(charsets.SINGLE_BYTE_TABLES).sort();
  const multi = Object.keys(charsets.MULTI_BYTE_SINGLES).sort();
  const python = ctx.runPython(REF, { codecs, multi });

  const cases = [];
  const notes = [];

  const fileVersion = source.match(HEADER)?.[0].match(/CPython (\S+)/)?.[1] ?? null;
  // A GENERATOR THAT DID NOT RUN IS A FAILING CASE, NOT A CRASH. Reading `.replace` off a
  // null took the whole run down on Windows with a `TypeError` that named neither the
  // generator nor the platform, so the suite had never completed there and nothing said so.
  // The reference now reports the outcome and this turns it into one legible failure.
  if (typeof python.generated !== 'string') {
    const g = python.generator ?? {};
    cases.push({
      name: 'scripts/charsets-table.py runs at all',
      kind: 'json',
      expected: { ran: true, returncode: 0 },
      actual: { ran: typeof python.generated === 'string', returncode: g.returncode ?? null },
    });
    notes.push(
      `charsets: the generator did not produce a table. path=${g.path} exists=${g.exists} ` +
        `returncode=${g.returncode} stdout_bytes=${g.stdout_bytes}` +
        (g.stderr ? `\n--- generator stderr ---\n${g.stderr}` : ''),
    );
    return { cases, notes };
  }
  // J90-P8F (#316 G4): from CPython 3.13 the reference answers through 3.12.13's frozen registry
  // (`charsets_ref.py`, `pinned`), the one the product decodes through on every interpreter. The
  // generator reads the LIVE registry, which 3.13/3.14 grew, so its byte-compare is asked of a
  // 3.11/3.12 reference only and WITHHELD above it, named in a note; every table, alias and
  // module case below still runs, against the pinned registry.
  cases.push({
    name: 'the reference answers the pinned 3.12 registry exactly when it is CPython 3.13 or later, against a literal',
    kind: 'json',
    expected: { pinned: !/^3\.1[12]\./.test(python.version) },
    actual: { pinned: python.pinned === true },
  });
  if (python.pinned) {
    notes.push(
      `1 case withheld from Python 3.13 (the reference is ${python.version}): \`src/charsets.ts is what ` +
        'scripts/charsets-table.py writes for the live registry` — charsets.ts is 3.12.13\'s registry, ' +
        "which the product pins; run the reference on 3.12 to arm it",
    );
  } else cases.push({
    name: 'src/charsets.ts is what scripts/charsets-table.py writes for the live registry (header line and expat version excluded)',
    kind: 'bytes',
    expected: python.generated.replace(HEADER, '').replace(EXPAT, '(expat)'),
    actual: source.replace(HEADER, '').replace(EXPAT, '(expat)'),
  });
  cases.push({
    name: 'src/charsets.ts carries the generator\'s header',
    kind: 'json',
    expected: true,
    actual: HEADER.test(source) && source.startsWith('// GENERATED by scripts/charsets-table.py'),
  });
  cases.push({ name: 'CODEC_MODULES is what pkgutil finds under encodings', kind: 'json', expected: python.modules, actual: [...charsets.CODEC_MODULES].sort() });
  cases.push({ name: 'CODEC_ALIASES is encodings.aliases.aliases', kind: 'json', expected: python.aliases, actual: charsets.CODEC_ALIASES });
  // THE SET, not just the contents. Everything below iterates the port's own keys, so a table
  // the port LOSES generates no case at all; these two compare the key set the loaded artefact
  // carries against the key set the generator writes, so a shrinking table set is a failure
  // and not a smaller number. See `generatedKeys` above for the measurement that motivated it.
  cases.push({
    name: 'SINGLE_BYTE_TABLES holds exactly the codecs the generator writes — a table the port LOST is a failure, not one fewer case',
    kind: 'json',
    expected: generatedKeys(python.generated, 'SINGLE_BYTE_TABLES'),
    actual: codecs,
  });
  cases.push({
    name: 'MULTI_BYTE_SINGLES holds exactly the codecs the generator writes — a table the port LOST is a failure, not one fewer case',
    kind: 'json',
    expected: generatedKeys(python.generated, 'MULTI_BYTE_SINGLES'),
    actual: multi,
  });
  for (const codec of codecs) {
    const table = charsets.SINGLE_BYTE_TABLES[codec];
    cases.push({
      name: `single-byte ${codec}: all 256 bytes decode as CPython decodes them (errors="replace")`,
      kind: 'bytes',
      expected: python.tables[codec] ?? `<no such codec on the reference: ${codec}>`,
      actual: `${table.low ?? ASCII}${table.high}`,
    });
  }
  for (const codec of multi) {
    cases.push({
      name: `multi-byte ${codec}: which of 0x80..0xFF is a character on its own to CPython`,
      kind: 'bytes',
      expected: python.multi_singles[codec] ?? `<no such codec on the reference: ${codec}>`,
      actual: charsets.MULTI_BYTE_SINGLES[codec],
    });
  }
  notes.push(
    `${codecs.length} single-byte codecs, ${multi.length} multi-byte codecs' single bytes, ${Object.keys(charsets.CODEC_ALIASES).length} aliases, ` +
      `${charsets.CODEC_MODULES.size} modules; src/charsets.ts was generated by CPython ${fileVersion}, the reference here is CPython ${python.version}`,
  );

  // ------------------------------------------------------------------ the ten CJK codecs
  //
  // `decodeCharset` comes from `dist/`, the artefact `package.json` `files:` ships and the
  // one the MCP server executes — same reason comparison 3 above reads `dist/charsets.js`
  // rather than the source. A port that decodes correctly in TypeScript and ships a stale
  // bundle is a port that is wrong for every user of it.
  const docread = await import(pathToFileURL(join(ctx.runtimeTs, 'dist', 'docread.js')).href);
  const cjk = ctx.runPython(CJK_REF, { codecs: CJK });
  const cjkseams = await import(pathToFileURL(join(ctx.runtimeTs, 'dist', 'cjkseams.js')).href);
  const bytecodecs = await import(pathToFileURL(join(ctx.runtimeTs, 'dist', 'bytecodecseams.js')).href);
  const tables = ctx.runPython(TABLES_REF, { codecs: [...CJK, ...BYTE] });
  cases.push({ name: 'cjk tables: the codecs cjkseams.ts carries', kind: 'json', expected: [...CJK].sort(), actual: [...cjkseams.CJK_CODECS].sort() });
  // From 3.13 the live codecs are not the registry the file was written from: asked of 3.11/3.12.
  if (/^3\.1[12]\./.test(tables.version)) {
    cases.push({
      name: 'src/cjkseams.ts is what scripts/charsets-table.py --cjk writes (header lines excluded)',
      kind: 'bytes',
      expected: (tables.generated ?? '<the generator failed>').replace(HEADER, ''),
      actual: readFileSync(join(ctx.runtimeTs, 'src', 'cjkseams.ts'), 'utf8').replace(HEADER, ''),
    });
  }
  for (const codec of CJK) {
    const hash = createHash('sha256');
    let count = 0;
    for (const bytes of cjkInputs(codec)) {
      hash.update(`${cjkseams.decodeCjk(bytes, codec)}\x1f`, 'utf8');
      count += 1;
    }
    cases.push({
      name: `cjk tables ${codec}: every one- and two-byte string and the longer sequences, ${count} decodes as CPython's`,
      kind: 'json',
      expected: tables.answers[codec],
      actual: [count, hash.digest('hex')],
    });
  }

  cases.push({ name: 'byte codecs: the codecs bytecodecseams.ts carries', kind: 'json', expected: [...BYTE].sort(), actual: [...bytecodecs.BYTE_CODECS].sort() });
  for (const codec of BYTE) {
    const hash = createHash('sha256');
    let count = 0;
    for (const bytes of cjkInputs(codec)) {
      hash.update(`${bytecodecs.decodeByteCodec(bytes, codec)}\x1f`, 'utf8');
      count += 1;
    }
    cases.push({
      name: `byte codec ${codec}: every one- and two-byte string and the longer sequences, ${count} decodes as CPython's`,
      kind: 'json',
      expected: tables.answers[codec],
      actual: [count, hash.digest('hex')],
    });
  }

  cases.push({
    name: 'cjk: the seeded corpus is the same 300 inputs the counts below were measured over',
    kind: 'json',
    expected: { digest: CORPUS_DIGEST, count: 300 },
    actual: { digest: digest(cjk.inputs), count: cjk.inputs.length },
  });

  for (const codec of CJK) {
    const reference = cjk.answers[codec];
    if (!Array.isArray(reference)) {
      cases.push({
        name: `cjk ${codec}: the reference has this codec at all`,
        kind: 'json',
        expected: true,
        actual: false,
      });
      continue;
    }
    cases.push({
      name: `cjk ${codec}: the reader answers the 300 as CPython does`,
      kind: 'string',
      expected: reference.join(SEP),
      actual: cjk.inputs.map((hex) => docread.decodeCharset(Buffer.from(hex, 'hex'), codec)).join(SEP),
    });
    cases.push({
      name: `cjk ${codec}: the reference's own 300 answers, anchored`,
      kind: 'string',
      expected: PINNED[codec],
      actual: digest(reference),
    });
  }

  // ------------------------------------------------------- the stateful codecs (J105-PT49)
  const stateful = await import(pathToFileURL(join(ctx.runtimeTs, 'dist', 'statefulcharsets.js')).href);
  const statefulRef = ctx.runPython(STATEFUL_REF, { codecs: [...stateful.STATEFUL_CODECS], count: 2000 });
  for (const codec of stateful.STATEFUL_CODECS) {
    const reference = statefulRef[codec];
    cases.push({
      name: `stateful ${codec}: 2000 valid, cut and flipped strings; text, and where strict stops and why`,
      kind: 'json',
      expected: reference.answers,
      actual: reference.inputs.map((hex) => statefulAnswer(stateful, Buffer.from(hex, 'hex'), codec)),
    });
    const hash = createHash('sha256');
    let count = 0;
    for (const bytes of everyInput(codec)) {
      hash.update(`${JSON.stringify(statefulAnswer(stateful, bytes, codec))}\n`);
      count += 1;
    }
    cases.push({
      name: `stateful ${codec}: every pair of each character set and every short escape, ${count} decodes as CPython's`,
      kind: 'json',
      expected: reference.every,
      actual: [count, hash.digest('hex')],
    });
  }

  // ---------------------------------------------------- iso-2022-jp, by character not count
  const isoChars = cjk.iso.chars;
  const isoText = cjk.iso.text;
  const isoReader = (hex) => docread.decodeCharset(Buffer.from(hex, 'hex'), cjk.iso.module);
  cases.push({
    name: `cjk ${ISO.module}: every character CPython round-trips, decoded by the reader as CPython does`,
    kind: 'string',
    expected: isoChars.join(SEP),
    actual: cjk.iso.hex.map(isoReader).join(SEP),
  });
  cases.push({
    name: `cjk ${ISO.module}: how many characters the reference round-trips at all`,
    kind: 'json',
    expected: ISO.census,
    actual: isoChars.length,
  });
  cases.push({
    name: `cjk ${ISO.module}: the reference's own census answers, anchored`,
    kind: 'string',
    expected: ISO.censusReference,
    actual: digest(isoChars),
  });
  cases.push({
    name: `cjk ${ISO.module}: the 900 seeded strings of valid text, decoded by the reader as CPython does`,
    kind: 'string',
    expected: isoText.join(SEP),
    actual: cjk.iso.text_hex.map(isoReader).join(SEP),
  });
  cases.push({
    name: `cjk ${ISO.module}: how many valid-text inputs the reference was asked`,
    kind: 'json',
    expected: ISO.textInputs,
    actual: isoText.length,
  });
  cases.push({
    name: `cjk ${ISO.module}: the reference's own 900 answers, anchored`,
    kind: 'string',
    expected: ISO.textReference,
    actual: digest(isoText),
  });

  // J96-2 (#316 G8): the generated Python tables. `charsets.ts` and `htmlentities.ts` are compiled
  // by crabpot to `bantamkit/_generated/`; each export there must be the port's, entry for entry in
  // the order JS enumerates it (comparisons 1-3 above hold the port to CPython, so these hold the
  // generated Python to CPython too). The product reads the registry through `_codecs312`, a
  // literal kept for its import cost (J96-2) and held equal to the generated one here; and the entity map is held to `html.entities.html5`,
  // the table CPython's `html.unescape` reads (the same 2231 entries on 3.11-3.14, measured).
  const htmlentities = await import(pathToFileURL(join(ctx.runtimeTs, 'dist', 'htmlentities.js')).href);
  const gen = ctx.runPython(GENERATED_REF, {});
  const nested = (obj) =>
    Object.entries(obj).map(([k, v]) => [k, v !== null && typeof v === 'object' ? nested(v) : v]);
  const byKey = (pairs) => [...pairs].sort((a, b) => (a[0] < b[0] ? -1 : a[0] > b[0] ? 1 : 0));
  const genCases = [
    ['CODEC_MODULES', [...charsets.CODEC_MODULES], gen.codec_modules],
    ['CODEC_ALIASES', nested(charsets.CODEC_ALIASES), gen.codec_aliases],
    ['SINGLE_BYTE_TABLES', nested(charsets.SINGLE_BYTE_TABLES), gen.single_byte_tables],
    ['MULTI_BYTE_SINGLES', nested(charsets.MULTI_BYTE_SINGLES), gen.multi_byte_singles],
    // J103-AY (J103-AR M3): the byte maps an XML declaration may name, read by both halves.
    ['XML_EXPAT_CODECS', [...charsets.XML_EXPAT_CODECS], gen.xml_expat_codecs],
    ['HTML5_ENTITIES', [...htmlentities.HTML5_ENTITIES], gen.html5_entities],
  ];
  for (const [exportName, port, python] of genCases) {
    const module = exportName === 'HTML5_ENTITIES' ? 'htmlentities' : 'charsets';
    cases.push({
      name: `generated (J96-2): _generated/${module}.py ${exportName} is the port's, entry for entry in JS order`,
      kind: 'json',
      expected: port,
      actual: python,
    });
  }
  cases.push({
    name: 'generated (J96-2): HTML5_ENTITIES holds exactly html.entities.html5, the table html.unescape reads',
    kind: 'json',
    expected: gen.live_html5,
    actual: byKey([...htmlentities.HTML5_ENTITIES]),
  });
  cases.push({
    name: 'generated (J96-2): _codecs312 (what stdlib312.codec_module reads) is the port\'s registry, as a frozenset and a dict',
    kind: 'json',
    expected: {
      modules: [...charsets.CODEC_MODULES].sort(),
      aliases: byKey(Object.entries(charsets.CODEC_ALIASES)),
      modules_type: 'frozenset',
      aliases_type: 'dict',
    },
    actual: gen.product,
  });
  notes.push(
    `generated (J96-2): ${genCases.length} exports of _generated/charsets.py and htmlentities.py against dist/, ` +
      `reference CPython ${gen.version}`,
  );

  // J96-1: every module the port lists, through the reader's charset decode on both sides.
  const sweep = j96CharsetCases(ctx, docread, [...charsets.CODEC_MODULES].sort());
  cases.push(...sweep.cases);
  notes.push(sweep.note);

  notes.push(
    `cjk: ${CJK.length} codecs x 300 seeded byte strings and ${ISO.census} iso2022_jp characters + ${ISO.textInputs} strings, ` +
      `reference CPython ${cjk.version} against Node ${process.version} (ICU ${process.versions.icu}). ` +
      'The pinned counts and digests move with EITHER version — the note names both so a red run can be read.',
  );
  return { cases, notes };
}
